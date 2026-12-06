import { useEffect, useRef, useState } from 'react'

// Mesh voice chat for one Watch Party room. Signalling goes through the same
// authenticated room events as everything else; audio is peer-to-peer WebRTC.
// Mesh is deliberately capped: above ~8 speakers a room should use an SFU.
const MAX_VOICE = 8
const VOL_KEY = 'ms.watch.volumes'
const RTC_CONFIG = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }
  ]
}

function loadVolumes() {
  try { return JSON.parse(localStorage.getItem(VOL_KEY) || '{}') || {} } catch { return {} }
}

export default function useVoiceChat({ me, members, enabled, act }) {
  const [on, setOn] = useState(false)
  const [micOn, setMicOn] = useState(true)
  const [speaking, setSpeaking] = useState({})
  const [volumes, setVolumesState] = useState(loadVolumes)
  const [error, setError] = useState('')
  const [peerCount, setPeerCount] = useState(0)

  const mePub = me?.pub || ''
  const membersRef = useRef(members)
  membersRef.current = members
  const actRef = useRef(act)
  actRef.current = act
  const onRef = useRef(false)
  const micRef = useRef(true)
  const localRef = useRef(null)
  const ctxRef = useRef(null)
  const localAnalyser = useRef(null)
  const peers = useRef(new Map())

  function sendSig(to, sig) {
    try { actRef.current?.('rtc', { to, sig }) } catch {}
  }

  function attachAudio(pub, stream) {
    const peer = peers.current.get(pub)
    if (!peer) return
    try {
      const audio = new Audio()
      audio.srcObject = stream
      audio.autoplay = true
      audio.playsInline = true
      audio.volume = Math.max(0, Math.min(1, Number(volumes[pub]) ?? 1))
      audio.play().catch(() => {})
      peer.audio = audio
      const ctx = ctxRef.current
      if (ctx) {
        try {
          const src = ctx.createMediaStreamSource(stream)
          const an = ctx.createAnalyser()
          an.fftSize = 512
          src.connect(an)
          peer.analyser = an
        } catch {}
      }
    } catch {}
  }

  function dropPeer(pub, notify) {
    const peer = peers.current.get(pub)
    if (!peer) return
    if (notify) sendSig(pub, { bye: 1 })
    try { peer.pc.close() } catch {}
    try { peer.audio?.pause?.() } catch {}
    peers.current.delete(pub)
    setPeerCount(peers.current.size)
  }

  async function offerTo(peer, pub) {
    try {
      const offer = await peer.pc.createOffer()
      await peer.pc.setLocalDescription(offer)
      peer.offeredAt = Date.now()
      sendSig(pub, { sdp: peer.pc.localDescription })
    } catch {}
  }

  function createPeer(pub) {
    const old = peers.current.get(pub)
    if (old) return old
    let pc
    try { pc = new RTCPeerConnection(RTC_CONFIG) } catch { return null }
    const peer = { pc, audio: null, analyser: null, pending: [], offeredAt: 0 }
    const local = localRef.current
    if (local) for (const tr of local.getTracks()) { try { pc.addTrack(tr, local) } catch {} }
    pc.onicecandidate = (e) => {
      if (e.candidate) sendSig(pub, { candidate: e.candidate })
    }
    pc.ontrack = (e) => {
      const stream = e.streams?.[0] || new MediaStream([e.track])
      attachAudio(pub, stream)
    }
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        if (pc.connectionState === 'failed') dropPeer(pub, false)
      }
    }
    peers.current.set(pub, peer)
    setPeerCount(peers.current.size)
    return peer
  }

  function ensurePeers() {
    if (!onRef.current || !localRef.current) return
    const list = Array.isArray(membersRef.current) ? membersRef.current : []
    if (list.length > MAX_VOICE + 1) {
      setError(`Голосовой чат рассчитан на ${MAX_VOICE} участников`)
      return
    }
    for (const m of list) {
      if (!m || m.pub === mePub || !m.online) continue
      let peer = peers.current.get(m.pub)
      if (peer && (peer.pc.connectionState === 'failed' || peer.pc.connectionState === 'closed')) {
        dropPeer(m.pub, false)
        peer = null
      }
      if (!peer) {
        if (mePub < m.pub) {
          peer = createPeer(m.pub)
          if (peer) offerTo(peer, m.pub)
        }
        continue
      }
      // The other side may have started voice after our first offer was ignored.
      if (mePub < m.pub && peer.pc.connectionState === 'new' && Date.now() - peer.offeredAt > 5000) {
        offerTo(peer, m.pub)
      }
    }
  }

  async function onSignal(from, sig) {
    if (!onRef.current || !from || !sig) return
    if (sig.bye) { dropPeer(from, false); return }
    let peer = peers.current.get(from)
    if (sig.sdp) {
      if (!peer) peer = createPeer(from)
      if (!peer) return
      try {
        if (sig.sdp.type === 'offer') {
          if (peer.pc.signalingState !== 'stable') {
            try { await peer.pc.setLocalDescription({ type: 'rollback' }) } catch {}
          }
          await peer.pc.setRemoteDescription(sig.sdp)
          for (const c of peer.pending.splice(0)) {
            try { await peer.pc.addIceCandidate(c) } catch {}
          }
          const answer = await peer.pc.createAnswer()
          await peer.pc.setLocalDescription(answer)
          sendSig(from, { sdp: peer.pc.localDescription })
        } else if (sig.sdp.type === 'answer' && peer.pc.signalingState === 'have-local-offer') {
          await peer.pc.setRemoteDescription(sig.sdp)
          for (const c of peer.pending.splice(0)) {
            try { await peer.pc.addIceCandidate(c) } catch {}
          }
        }
      } catch {}
    } else if (sig.candidate && peer) {
      if (peer.pc.remoteDescription && peer.pc.remoteDescription.type) {
        try { await peer.pc.addIceCandidate(sig.candidate) } catch {}
      } else {
        peer.pending.push(sig.candidate)
      }
    }
  }

  async function start() {
    if (onRef.current) return
    if (!enabled) { setError('В этой комнате голос отключён'); return }
    setError('')
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no media')
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      })
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      try { await ctx.resume() } catch {}
      ctxRef.current = ctx
      const src = ctx.createMediaStreamSource(stream)
      const an = ctx.createAnalyser()
      an.fftSize = 512
      src.connect(an)
      localAnalyser.current = an
      localRef.current = stream
      onRef.current = true
      micRef.current = true
      setOn(true)
      setMicOn(true)
      actRef.current?.('mic', { on: true })
      setTimeout(ensurePeers, 60)
    } catch {
      setError('Не удалось включить микрофон. Разреши доступ в настройках устройства.')
    }
  }

  function stop() {
    onRef.current = false
    setOn(false)
    for (const pub of [...peers.current.keys()]) dropPeer(pub, true)
    try { localRef.current?.getTracks?.().forEach((t) => t.stop()) } catch {}
    localRef.current = null
    localAnalyser.current = null
    try { ctxRef.current?.close?.() } catch {}
    ctxRef.current = null
    actRef.current?.('mic', { on: false })
  }

  function toggleMic() {
    const next = !micRef.current
    micRef.current = next
    setMicOn(next)
    try { localRef.current?.getAudioTracks?.().forEach((t) => { t.enabled = next }) } catch {}
    actRef.current?.('mic', { on: next })
  }

  function setVolume(pub, value) {
    const v = Math.max(0, Math.min(1, Number(value) || 0))
    const next = { ...volumes, [pub]: v }
    setVolumesState(next)
    try { localStorage.setItem(VOL_KEY, JSON.stringify(next)) } catch {}
    const peer = peers.current.get(pub)
    if (peer?.audio) peer.audio.volume = v
  }

  function muteAll() {
    const next = { ...volumes }
    for (const m of membersRef.current || []) next[m.pub] = 0
    setVolumesState(next)
    try { localStorage.setItem(VOL_KEY, JSON.stringify(next)) } catch {}
    for (const p of peers.current.values()) if (p.audio) p.audio.volume = 0
  }

  useEffect(() => {
    if (on) ensurePeers()
  }, [members, on])

  useEffect(() => {
    if (!enabled && onRef.current) stop()
  }, [enabled])

  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => {
      const now = {}
      const read = (an) => {
        if (!an) return 0
        try {
          const buf = new Uint8Array(an.frequencyBinCount)
          an.getByteFrequencyData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) sum += buf[i]
          return sum / buf.length
        } catch { return 0 }
      }
      if (read(localAnalyser.current) > 13) now[mePub] = true
      for (const [pub, p] of peers.current) {
        if (p.audio && read(p.analyser) > 8) now[pub] = true
      }
      setSpeaking(now)
    }, 420)
    return () => clearInterval(timer)
  }, [on, mePub])

  useEffect(() => () => {
    onRef.current = false
    for (const p of peers.current.values()) {
      try { p.pc.close() } catch {}
      try { p.audio?.pause?.() } catch {}
    }
    peers.current.clear()
    try { localRef.current?.getTracks?.().forEach((t) => t.stop()) } catch {}
    try { ctxRef.current?.close?.() } catch {}
  }, [])

  return {
    on, micOn, speaking, volumes, error, peerCount,
    start, stop, toggleMic, setVolume, muteAll, onSignal, ensurePeers
  }
}

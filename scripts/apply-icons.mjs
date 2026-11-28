import { readFileSync, writeFileSync } from 'node:fs'

let src = readFileSync('src/App.jsx', 'utf8')
const fails = []
let count = 0

function rep(find, replace, all = false) {
  if (!src.includes(find)) { fails.push(find.slice(0, 60)); return }
  if (all) src = src.split(find).join(replace)
  else src = src.replace(find, replace)
  count++
}

rep(`import { decrypt as nip04Decrypt, encrypt as nip04Encrypt } from 'nostr-tools/nip04'`,
  `import { decrypt as nip04Decrypt, encrypt as nip04Encrypt } from 'nostr-tools/nip04'
import Icon from './Icons'`)

rep(`{playing ? '\u275A\u275A' : '\u25B6'}`,
  `{playing ? <Icon name="pause" size={20} /> : <Icon name="play" size={20} />}`, true)

rep(`<div className="p-file">\uD83C\uDFAC {p.name}</div>`, `<div className="p-file"><Icon name="video" size={15} /> {p.name}</div>`)
rep(`<div className="p-file">\uD83D\uDCC4 {p.name}</div>`, `<div className="p-file"><Icon name="file" size={15} /> {p.name}</div>`)
rep(`<button className="p-del" onClick={onRemove}>\u2715</button>`, `<button className="p-del" onClick={onRemove}><Icon name="close" size={13} /></button>`)
rep(`{!sound && <span className="vn-play">\uD83D\uDD0A</span>}`, `{!sound && <span className="vn-play"><Icon name="volume" size={20} /></span>}`)
rep(`<span className="file-ico">\uD83D\uDCC4</span>`, `<span className="file-ico"><Icon name="file" size={20} /></span>`)
rep(`<span className="file-ico">\u25B6</span>`, `<span className="file-ico"><Icon name="play" size={18} /></span>`)

rep(`{c.pinned ? '\uD83D\uDCCC ' : ''}{c.name}`, `{c.pinned ? <Icon name="pin" size={13} className="pin-mini" /> : null}{c.name}`)
rep(`{c.muted ? <span className="tag">\uD83D\uDD15</span> : null}`, `{c.muted ? <span className="tag"><Icon name="bell-off" size={12} /></span> : null}`)

rep(`: last ? \`\${last.pub === pub ? '\u0412\u044B: ' : (!isDm(c) && last.n ? last.n + ': ' : '')}\${last.x || (last.a?.length ? '\uD83D\uDCCE \u0412\u043B\u043E\u0436\u0435\u043D\u0438\u0435' : last.st || '')}\``,
  `: last ? <>{last.pub === pub ? '\u0412\u044B: ' : (!isDm(c) && last.n ? last.n + ': ' : '')}{last.x || (last.a?.length ? <><Icon name="attach" size={12} /> \u0412\u043B\u043E\u0436\u0435\u043D\u0438\u0435</> : last.st || '')}</>`)

rep(`<div className="logo">\uD83D\uDCAC</div>`, `<div className="logo"><Icon name="chat" size={40} /></div>`)
rep(`<div className="empty-icon">\uD83D\uDCAC</div>`, `<div className="empty-icon"><Icon name="chat" size={38} /></div>`)

rep(`title="\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438">\u2699\uFE0F</button>`, `title="\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438"><Icon name="settings" size={21} /></button>`)
rep(`title="\u041F\u043E\u0437\u0432\u043E\u043D\u0438\u0442\u044C">\uD83D\uDCDE</button>`, `title="\u041F\u043E\u0437\u0432\u043E\u043D\u0438\u0442\u044C"><Icon name="phone" size={21} /></button>`)
rep(`setModal(isDm(active) ? 'chatdm' : active.type === 'saved' ? 'chatsaved' : 'chat') }}>\u22EF</button>`,
  `setModal(isDm(active) ? 'chatdm' : active.type === 'saved' ? 'chatsaved' : 'chat') }}><Icon name="more" size={21} /></button>`)

rep(`<span className="pin-ico">\uD83D\uDCCC</span>`, `<span className="pin-ico"><Icon name="pin" size={18} /></span>`)
rep(`onClick={(e) => { e.stopPropagation(); unpinMsg() }}>\u2715</button>`, `onClick={(e) => { e.stopPropagation(); unpinMsg() }}><Icon name="close" size={17} /></button>`)

rep(`{own ? (m.sent ? (i <= maxReadIdx ? ' \u2713\u2713' : ' \u2713') : m.failed ? ' \u2757' : ' \u23F3') : ''}`,
  `{own ? (m.sent ? (i <= maxReadIdx ? <Icon name="check-double" size={15} /> : <Icon name="check" size={15} />) : m.failed ? <Icon name="alert" size={14} /> : <Icon name="clock" size={14} />) : ''}`)

rep(`setAtBottom(true) }}>\u2193</button>`, `setAtBottom(true) }}><Icon name="arrow-down" size={20} /></button>`)

rep(`<button className="icon" onClick={() => { setEditing(null); setDraft('') }}>\u2715</button>`,
  `<button className="icon" onClick={() => { setEditing(null); setDraft('') }}><Icon name="close" size={19} /></button>`)
rep(`<button className="icon" onClick={() => setReplyTo(null)}>\u2715</button>`,
  `<button className="icon" onClick={() => setReplyTo(null)}><Icon name="close" size={19} /></button>`)

rep(`<button onClick={() => photoRef.current?.click()}>\uD83D\uDDBC \u0424\u043E\u0442\u043E \u0438 \u0432\u0438\u0434\u0435\u043E</button>`,
  `<button onClick={() => photoRef.current?.click()}><Icon name="image" size={20} /> \u0424\u043E\u0442\u043E \u0438 \u0432\u0438\u0434\u0435\u043E</button>`)
rep(`<button onClick={() => fileRef.current?.click()}>\uD83D\uDCCE \u0424\u0430\u0439\u043B</button>`,
  `<button onClick={() => fileRef.current?.click()}><Icon name="file" size={20} /> \u0424\u0430\u0439\u043B</button>`)
rep(`<button onClick={startRec}>\uD83C\uDF99 \u0413\u043E\u043B\u043E\u0441\u043E\u0432\u043E\u0435</button>`,
  `<button onClick={startRec}><Icon name="mic" size={20} /> \u0413\u043E\u043B\u043E\u0441\u043E\u0432\u043E\u0435</button>`)
rep(`<button onClick={startVnote}>\uD83C\uDFA5 \u0412\u0438\u0434\u0435\u043E \u043A\u0440\u0443\u0436\u043E\u043A</button>`,
  `<button onClick={startVnote}><Icon name="circle-video" size={20} /> \u0412\u0438\u0434\u0435\u043E \u043A\u0440\u0443\u0436\u043E\u043A</button>`)
rep(`setStickerOpen(true) }}>\uD83D\uDE00 \u0421\u0442\u0438\u043A\u0435\u0440\u044B</button>`,
  `setStickerOpen(true) }}><Icon name="sticker" size={20} /> \u0421\u0442\u0438\u043A\u0435\u0440\u044B</button>`)
rep(`<button onClick={() => stickerRef.current?.click()}>\uD83D\uDDBC \u0421\u0442\u0438\u043A\u0435\u0440 \u0438\u0437 \u0444\u043E\u0442\u043E</button>`,
  `<button onClick={() => stickerRef.current?.click()}><Icon name="image" size={20} /> \u0421\u0442\u0438\u043A\u0435\u0440 \u0438\u0437 \u0444\u043E\u0442\u043E</button>`)

rep(`<button className="btn ghost wide" onClick={openSaved}>\u2B50 \u0418\u0437\u0431\u0440\u0430\u043D\u043D\u043E\u0435</button>`,
  `<button className="btn ghost wide" onClick={openSaved}><Icon name="saved" size={18} /> \u0418\u0437\u0431\u0440\u0430\u043D\u043D\u043E\u0435</button>`)

rep(`<span className="settings-arrow">\u203A</span>`,
  `<span className="settings-arrow"><Icon name="chevron-down" size={16} style={{ transform: 'rotate(-90deg)' }} /></span>`, true)

rep(`<button className="icon" onClick={() => setEditor(null)}>\u2715</button>`,
  `<button className="icon" onClick={() => setEditor(null)}><Icon name="close" size={20} /></button>`)

rep(`<button className="call-btn decline" onClick={declineCall}>\u2715</button>`,
  `<button className="call-btn decline" onClick={declineCall}><Icon name="phone-off" size={26} /></button>`)
rep(`{incoming.video ? '\uD83D\uDCF9' : '\uD83D\uDCDE'}</button>`,
  `{incoming.video ? <Icon name="video" size={26} /> : <Icon name="phone" size={26} />}</button>`)
rep(`{call.video ? '\uD83D\uDCF7' : '\uD83D\uDCF9'}</button>`,
  `{call.video ? <Icon name="video-off" size={24} /> : <Icon name="video" size={24} />}</button>`)
rep(`<button className="call-btn ghost" onClick={flipCamera}>\uD83D\uDD04</button>`,
  `<button className="call-btn ghost" onClick={flipCamera}><Icon name="flip" size={24} /></button>`)
rep(`<button className="call-btn ghost" onClick={toggleMute}>{call.muted ? '\uD83D\uDD07' : '\uD83C\uDF99'}</button>`,
  `<button className="call-btn ghost" onClick={toggleMute}>{call.muted ? <Icon name="mic-off" size={24} /> : <Icon name="mic" size={24} />}</button>`)
rep(`<button className="call-btn decline" onClick={endCall}>\u2715</button>`,
  `<button className="call-btn decline" onClick={endCall}><Icon name="phone-off" size={26} /></button>`)

rep(`<button className="call-btn decline" onClick={() => setVnote(null)}>\u2715</button>`,
  `<button className="call-btn decline" onClick={() => setVnote(null)}><Icon name="close" size={26} /></button>`)
rep(`<button className="call-btn accept" onClick={sendVnote}>\u27A4</button>`,
  `<button className="call-btn accept" onClick={sendVnote}><Icon name="send" size={24} /></button>`)
rep(`<button className="call-btn decline" onClick={cancelVnote}>\u2715</button>`,
  `<button className="call-btn decline" onClick={cancelVnote}><Icon name="close" size={26} /></button>`)
rep(`<button className="call-btn accept" onClick={stopVnote}>\u25A0</button>`,
  `<button className="call-btn accept" onClick={stopVnote}><Icon name="stop" size={24} /></button>`)

rep(`<button className="viewer-close" onClick={() => setViewer('')}>\u2715</button>`,
  `<button className="viewer-close" onClick={() => setViewer('')}><Icon name="close" size={22} /></button>`)

rep(`<button className="send" type="submit">\u27A4</button>`, `<button className="send" type="submit"><Icon name="send" size={21} /></button>`)
rep(`<button className="send mic" type="button" onClick={startRec} title="\u0413\u043E\u043B\u043E\u0441\u043E\u0432\u043E\u0435">\uD83C\uDFA4</button>`,
  `<button className="send mic" type="button" onClick={startRec} title="\u0413\u043E\u043B\u043E\u0441\u043E\u0432\u043E\u0435"><Icon name="mic" size={22} /></button>`)

rep(`\u0432 \u043C\u0435\u043D\u044E \u22EF.`, `\u0432 \u043C\u0435\u043D\u044E \u00AB\u22EF\u00BB.`)

writeFileSync('src/App.jsx', src)
console.log('applied:', count)
console.log('FAILED (' + fails.length + '):')
console.log(fails.map((f) => '  · ' + f).join('\n'))

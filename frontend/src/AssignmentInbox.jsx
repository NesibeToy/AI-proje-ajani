import { useState } from 'react'
import { request } from './api'

function AssignmentCard({ item, profile, onChanged }) {
  const [reporting, setReporting] = useState(false)
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const personal = item.kind === 'assigned'
  const waiting = personal && !item.answer
  const decision = personal ? item.answer : item.kind
  const name = personal ? 'Sen' : item.member
  let heading = item.reminder_on ? 'Hatırlatma · Görev yanıtını bekliyor' : 'Sana yeni bir görev atandı'
  if (decision === 'accepted') heading = personal ? 'Görevi kabul ettin' : name + ' görevi kabul etti'
  if (decision === 'problem') heading = personal ? 'Sorunu yöneticiye ilettin' : name + ' sorun bildirdi'

  async function respond(answer) {
    setPending(true)
    setError('')
    try {
      const path = '/assignment-messages/' + item.id
      if (answer) {
        await request(path + '/reply', {
          method: 'POST', body: JSON.stringify({ member_id: profile.id, answer, note }),
        })
      } else {
        await request(path + '/read?user_id=' + profile.id, { method: 'PATCH' })
      }
      onChanged(Boolean(answer))
    } catch (err) { setError(err.message) }
    finally { setPending(false) }
  }

  return (
    <article className="assignment-card" data-unread={!item.read_at}>
      <small>{item.reminder_on || item.sent_on} · {heading}</small>
      <h3>{item.title}</h3>
      <p>{item.sprint || 'Sprint belirlenmedi'} · {item.deadline ? 'Teslim ' + item.deadline : 'Teslim tarihi belirlenmedi'}</p>
      {waiting && item.description && <p>{item.description}</p>}
      {item.note && <p className="issue-count">{item.note}</p>}
      {waiting && <p>{profile.name}, bu görevi üstlenebilir misin?</p>}
      {waiting && reporting ? (
        <form className="update-form" onSubmit={e => { e.preventDefault(); respond('problem') }}>
          <label>Başlamanı engelleyen nedir?
            <textarea value={note} onChange={e => setNote(e.target.value)} rows="3" maxLength={2000} required disabled={pending} />
          </label>
          <div className="documentation-actions">
            <button className="primary-button" disabled={pending || !note.trim()}>Yöneticiye bildir</button>
            <button type="button" className="text-button" disabled={pending} onClick={() => setReporting(false)}>Vazgeç</button>
          </div>
        </form>
      ) : (
        <div className="documentation-actions">
          {waiting && <>
            <button className="primary-button" disabled={pending} onClick={() => respond('accepted')}>Görevi kabul et</button>
            <button className="text-button" disabled={pending} onClick={() => setReporting(true)}>Bir sorun bildir</button>
          </>}
          {!item.read_at && <button className="text-button" disabled={pending} onClick={() => respond()}>Okundu işaretle</button>}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  )
}

export default function AssignmentInbox({ items, profile, onChanged }) {
  if (!items.length) return null
  const current = items.filter(item => !item.read_at || (item.kind === 'assigned' && !item.answer))
  const history = items.filter(item => !current.includes(item))
  const card = item => <AssignmentCard key={item.id} item={item} profile={profile} onChanged={onChanged} />
  return (
    <section className="panel assignment-inbox" lang="tr">
      <div className="panel-heading"><h2>✳ AI Agent · Görev bildirimleri</h2></div>
      {current.map(card)}
      {history.length > 0 && <details className="documentation-day">
        <summary>Geçmiş bildirimler ({history.length})</summary>
        {history.map(card)}
      </details>}
    </section>
  )
}

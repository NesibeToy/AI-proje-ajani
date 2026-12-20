import { useEffect, useState } from 'react'
import { request } from './api'
import './SprintAgent.css'

const api = (path, data) => request('/sprint-agent/' + path,
  data ? { method: 'POST', body: JSON.stringify(data) } : {})

export function PlanEditor({ users, sprints, onChanged }) {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState('')
  const [draft, setDraft] = useState(null)
  const [cloud, setCloud] = useState(false)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [archive, setArchive] = useState([])
  const today = new Date().toLocaleDateString('sv-SE')
  const choices = sprints.filter(s => s.end_date >= today)
  const sprintId = selected || String(choices.find(s => s.start_date <= today)?.id || choices[0]?.id || '')

  useEffect(() => {
    let live = true
    api('plans').then(data => { if (live) setArchive(data) })
      .catch(err => { if (live) setError(err.message) })
    return () => { live = false }
  }, [success])

  async function run(name, action) {
    setError('')
    setSuccess('')
    setPending(name)
    try { await action() }
    catch (err) { setError(err.message) }
    finally { setPending('') }
  }

  function importFile(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    run('Reading document…', async () => {
      if (file.size > 5000000) throw new Error('Maximum file size is 5 MB.')
      const result = await request('/sprint-agent/document?filename=' + encodeURIComponent(file.name), {
        method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' },
      })
      const combined = [text, result.text].filter(Boolean).join('\n')
      if (combined.length > 40000) throw new Error('Combined plan exceeds 40,000 characters.')
      setText(combined)
      setDraft(null)
    })
  }

  function edit(index, changes) {
    setDraft({ ...draft, tasks: draft.tasks.map((task, i) => i === index ? { ...task, ...changes } : task) })
  }

  function publish() {
    run('Publishing…', async () => {
      const result = await api('publish', { ...draft, text, sprint_id: Number(sprintId) })
      setDraft(null)
      setText('')
      setSuccess(result.count + ' tasks published. Daily check-ins run during the sprint.')
      await onChanged()
    })
  }

  return (
    <section className="panel plan-editor">
      <div className="panel-heading"><div><h2>Assign tasks to sprint</h2>
        <p>Turn decisions and assignments into daily team check-ins.</p></div><span className="plan-tag">✳ AI Agent</span></div>
      <fieldset className="update-form follow-up-form" disabled={Boolean(pending)}>
        <div className="plan-fields">
          <label>Sprint<select value={sprintId} onChange={e => setSelected(e.target.value)}>
            {!choices.length && <option value="">Create an active or upcoming sprint first</option>}
            {choices.map(s => <option key={s.id} value={s.id}>{s.name} · {s.start_date} → {s.end_date}</option>)}
          </select></label>
          <label>Append document · PDF, DOCX, TXT, MD · 5 MB<input type="file" accept=".pdf,.docx,.txt,.md" onChange={importFile} /></label>
        </div>
        <label>Decisions and detailed plan
          <textarea rows="7" value={text} maxLength={40000} onChange={e => { setText(e.target.value); setDraft(null) }}
            placeholder={`Karar: Bu sprintte giriş ekranı teslim edilecek.\n${users[0]?.name || 'Elif'}: Giriş ekranı | Form tasarımı, hata mesajları, mobil test\n${users[1]?.name || 'Mert'}: Giriş API | İstek doğrulama, testler\n${users[2]?.name || 'Zeynep'}: Veritabanı | Kullanıcı tablosu, test verileri`} />
        </label>
        <small>Her görevi ayrı satıra yazın. Örnek biçim “{users[0]?.name || 'Elif'}: Görev | adım 1, adım 2”. Yayımlamadan önce önerileri kontrol edin.</small>
        <label className="check-line"><input type="checkbox" checked={cloud} onChange={e => { setCloud(e.target.checked); setDraft(null) }} />
          Use Groq for free-form plans. Sends the plan and member names, IDs and departments to GroqCloud.</label>
        {!draft && <button type="button" className="primary-button" disabled={!text.trim()}
          onClick={() => run('Analyzing…', async () => setDraft(await api('preview', { text, cloud })))}>Preview assignments →</button>}
        {draft && <>
          <h3>{draft.mode} · Review {draft.tasks.length} assignments</h3>
          <label>Decisions and unassigned notes<textarea rows="3" value={draft.decisions}
            onChange={e => setDraft({ ...draft, decisions: e.target.value })} /></label>
          {!draft.tasks.length && <p>No clear assignments found. Add tasks below or include member names in the plan.</p>}
          {draft.tasks.map((task, i) => <div key={i} className="plan-item">
            <div className="plan-fields">
              <label>Task {i+1}<input value={task.title} maxLength={300} onChange={e => edit(i, { title: e.target.value })} /></label>
              <label>Owner<select value={task.owner || ''} onChange={e => edit(i, { owner: Number(e.target.value) })}>
                <option value="">Choose a member</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.name} · {u.department}</option>)}
              </select></label>
            </div>
            <label>Completion criteria · one per line<textarea rows="3" value={task.checks.join('\n')}
              onChange={e => edit(i, { checks: e.target.value.split('\n') })} /></label>
            <button type="button" className="text-button" onClick={() => setDraft({ ...draft, tasks: draft.tasks.filter((_, j) => j !== i) })}>Remove task</button>
          </div>)}
          <div className="documentation-actions">
            <button className="text-button" onClick={() => setDraft({ ...draft, tasks: [...draft.tasks, { title: '', owner: null, checks: [''] }] })}>+ Add task</button>
            <button className="primary-button" disabled={!sprintId || !draft.tasks.length || draft.tasks.some(t => !t.owner || !t.title.trim() || !t.checks.some(c => c.trim()))} onClick={publish}>Publish tasks & start tracking</button>
          </div>
        </>}
      </fieldset>
      {pending && <p role="status">{pending}</p>}
      {error && <p role="alert">{error}</p>}
      {success && <div className="notice" role="status">{success}</div>}
      {archive.map(plan => <details key={plan.id} className="documentation-day">
        <summary>{sprints.find(s => s.id === plan.sprint_id)?.name} · Published plan #{plan.id} · {plan.created_on}</summary>
        <strong>Decisions</strong><p>{plan.decisions || '—'}</p><strong>Original plan</strong><p>{plan.source}</p>
      </details>)}
    </section>
  )
}

export function DailyBriefing({ compact = false }) {
  const [day, setDay] = useState('')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    function load() {
      api('briefings' + (day ? '?day=' + day : '')).then(data => {
        if (live) { setReport(data); setError('') }
      }).catch(err => { if (live) setError(err.message) })
    }
    load()
    const timer = setInterval(load, 30000)
    return () => { live = false; clearInterval(timer) }
  }, [day])
  const entries = report?.entries || []
  if (compact && !entries.length && !error) return null
  const owners = [...new Set(entries.map(item => item.owner))]
  return (
    <section className="panel sprint-digest">
      <div className="panel-heading"><div><h2>Daily sprint briefing</h2>
        <p>{report?.day} · Based on member checklists and daily updates</p></div>
        {!compact && <select aria-label="Briefing date" value={day} onChange={e => { setDay(e.target.value); setReport(null) }}>
          <option value="">Today</option>
          {report?.dates.map(d => <option key={d}>{d}</option>)}
        </select>}
      </div>
      {error ? <p role="alert">{error}</p> : !report ? <p>Loading…</p> : !entries.length && <p>No published tasks in active sprints today.</p>}
      {owners.map(owner => {
        const rows = entries.filter(item => item.owner === owner)
        const done = rows.reduce((n, r) => n + r.checked.length, 0)
        const total = rows.reduce((n, r) => n + r.checks.length, 0)
        const waiting = rows.filter(r => r.needs_reply).length
        const issues = rows.filter(r => r.status === 'Blocked' || r.status === 'At Risk')
        const delta = rows.reduce((n, r) => n + (r.delta || 0), 0)
        return <details key={owner} className="documentation-day" open={!compact}>
          <summary><strong>{rows[0].member}</strong> · {rows.some(r => r.update_date) ? done + '/' + total + ' confirmed (' + Math.round(100*done/total) + '%)' : 'No report yet'}
            {rows.some(r => r.replied) && <span>Today {delta >= 0 ? '+' : ''}{delta} items</span>}
            {waiting > 0 && <span>{waiting} awaiting reply</span>}
            {issues.length > 0 && <span className="issue-count">{issues.length} risks / blockers</span>}
          </summary>
          {rows.map(row => <article key={row.task_id}>
            <strong>{row.sprint} · {row.title}</strong> · {row.percent == null ? 'Not reported' : row.percent + '%'} · {row.status || row.task_status}
            {row.needs_reply && <p>Awaiting today's reply</p>}
            {row.update_date && <p>{row.update_date} · {row.completed_work}</p>}
            {!!row.added.length && <p>Newly confirmed · {row.added.join(', ')}</p>}
            {!!row.missing.length && <p>Unconfirmed · {row.missing.join(', ')}</p>}
            {row.blockers && <p className="issue-count">Risk / blocker · {row.blockers}</p>}
            {row.planned_work && <p>Next · {row.planned_work}</p>}
          </article>)}
        </details>
      })}
    </section>
  )
}

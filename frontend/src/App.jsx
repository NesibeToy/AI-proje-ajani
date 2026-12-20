import { useState, useEffect, useRef, useCallback } from 'react'

import {
  request,
  getUsers,
  getMessages,
  sendMessage,
  markMessagesRead,
  getTasks,
  getSprints,
  getFollowUpNotifications,
  readFollowUpNotification,
  createSprint,
  assignTaskSprint,
  createTask,
  updateTaskStatus,
  getDailyUpdates,
  getBlockerAnalysis,
  saveBlockerTracking,
  saveBlockerResponse,
  setTaskDependency,
  saveDependencyReply,
  suggestDependency,
  approveDependencyQuestion,
  getProjectDocumentation,
  getDocumentationReport,
  createProjectDocumentationNote,
  createDailyUpdate
} from './api'

import './App.css'
import { PlanEditor, DailyBriefing } from './SprintAgent'
import AssignmentInbox from './AssignmentInbox'

const updateStatuses = {
  'On Track': 'done',
  'At Risk': 'in-progress',
  Blocked: 'blocked',
}

const initialUpdate = {
  user_id: '',
  task_id: '',
  completed_work: '',
  planned_work: '',
  blockers: '',
  status: 'On Track',
}

const isBlocked = (update) => update.status?.trim().toLowerCase() === 'blocked'

const initialsFor = (name) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('')

function App() {
  const [people, setPeople] = useState(null)
  const [failed, setFailed] = useState(false)
  const [profileId, setProfileId] = useState(() => sessionStorage.getItem('profileId'))

  useEffect(() => {
    let current = true
    getUsers()
      .then((data) => { if (current) setPeople(data.filter(({ role }) => ['manager', 'member'].includes(role))) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [])

  const profile = people?.find((person) => String(person.id) === profileId)
  function switchProfile() {
    sessionStorage.removeItem('profileId')
    setProfileId(null)
  }
  if (profile) return <Workspace people={people} profile={profile} onSwitch={switchProfile} />

  return (
    <main className="login" lang="tr">
      <section className="login-panel">
        <div className="brand"><div className="brand-mark">AI</div><strong>Project Assistant</strong></div>
        <h1>Kim olarak giriş yapıyorsunuz?</h1>
        <p>Devam etmek için profilinizi seçin.</p>
        {failed || people?.length === 0 ? (
          <div role="alert">
            {failed ? 'Profil listesi yüklenemedi.' : 'Kayıtlı profil bulunamadı.'}{' '}
            <button className="text-button" onClick={() => window.location.reload()}>Tekrar dene</button>
          </div>
        ) : !people ? <p role="status">Profiller yükleniyor…</p> :
          ['manager', 'member'].map((role) => {
            const group = people.filter((person) => person.role === role)
            return group.length > 0 && (
              <section className="login-group" key={role}>
                <h2>{role === 'manager' ? 'Yönetici' : 'Ekip üyeleri'}</h2>
                {group.map((person) => (
                  <button key={person.id} className={role} onClick={() => {
                    sessionStorage.setItem('profileId', String(person.id))
                    setProfileId(String(person.id))
                  }}>
                    <span className="avatar" aria-hidden="true">{initialsFor(person.name)}</span>
                    <span>{person.name}<small>{person.department}</small></span>
                    <span aria-hidden="true">→</span>
                  </button>
                ))}
              </section>
            )
          })}
      </section>
    </main>
  )
}

function Workspace({ profile, people, onSwitch }) {
  const isMember = profile.role === 'member'
  const memberId = isMember ? profile.id : undefined
  const initials = initialsFor(profile.name)
  const [messages, setMessages] = useState([])
  const [assignments, setAssignments] = useState([])
  const [chatError, setChatError] = useState('')
  const [chatVersion, setChatVersion] = useState(0)
  const refreshChat = () => setChatVersion((v) => v + 1)

  useEffect(() => {
    let current = true
    async function poll() {
      try {
        const [data, notices] = await Promise.all([
          getMessages(profile.id), request('/assignment-messages?user_id=' + profile.id),
        ])
        if (current) { setMessages(data); setAssignments(notices); setChatError('') }
      } catch (error) {
        if (current) setChatError(error.message)
      }
    }
    poll()
    const timer = setInterval(poll, 10000)
    return () => { current = false; clearInterval(timer) }
  }, [profile.id, chatVersion])
  const [tasks, setTasks] = useState([])
  const [sprints, setSprints] = useState([])
  const [users, setUsers] = useState([])
  const [updates, setUpdates] = useState([])
  const [updatesLoading, setUpdatesLoading] = useState(true)
  const [updatesError, setUpdatesError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submitPending = useRef(false)
  const [activeTab, setActiveTab] = useState(isMember ? 'Tasks' : 'Dashboard')
  const [newTask, setNewTask] = useState('')
  const [newDeadline, setNewDeadline] = useState('')
  const [newOwner, setNewOwner] = useState('')
  const [newUpdate, setNewUpdate] = useState({ ...initialUpdate, user_id: isMember ? String(profile.id) : '' })
  const [questions, setQuestions] = useState([])
  const [questionError, setQuestionError] = useState('')
  const [message, setMessage] = useState('')
  const [analysisRequest, setAnalysisRequest] = useState(0)
  const [analysisResult, setAnalysisResult] = useState(null)

  const loadData = useCallback(() => {
    return Promise.all([getTasks(memberId), people, memberId ? [] : getSprints()]).then(([taskData, userData, sprintData]) => {
      const formattedTasks = taskData.map((task) => ({
        id: task.id,
        title: task.title,
        assignedTo: task.assigned_to,
        sprintId: task.sprint_id,
        sprintName: task.sprint_name,
        ownerName: task.assigned_name || 'Unassigned',
        dependsOn: task.depends_on_id,
        owner: `${task.assigned_name || 'Unassigned'} · ${task.department || ''}`,
        status: task.status,
        due: task.deadline || 'Not set'
      }))

      const members = userData.filter(
        (user) => user.role === 'member'
      )

      setTasks(formattedTasks)
      setSprints(sprintData)
      setUsers(members)

      setNewOwner((current) =>
        current || String(members[0]?.id || '')
      )

      return true

    }).catch((error) => {
      setMessage(`Backend connection failed: ${error.message}`)
      return false
    })
  }, [memberId, people])

  useEffect(() => {
    loadData()
    if (!memberId) return
    const timer = setInterval(() => {
      loadData()
      setAnalysisRequest((version) => version + 1)
    }, 30000)
    return () => clearInterval(timer)
  }, [loadData, memberId])

  useEffect(() => {
    let current = true
    getDailyUpdates(memberId)
      .then((data) => { if (current) setUpdates(data) })
      .catch((error) => { if (current) setUpdatesError(error.message) })
      .finally(() => { if (current) setUpdatesLoading(false) })
    return () => { current = false }
  }, [memberId])

  useEffect(() => {
    if (updatesLoading) return

    let current = true
    getBlockerAnalysis(memberId)
      .then(({ blockers, risks }) => {
        if (current) setAnalysisResult({ request: analysisRequest, updates, blockers, risks: risks ?? [], error: '' })
      })
      .catch((error) => {
        if (current) setAnalysisResult({ request: analysisRequest, updates, blockers: null, error: error.message })
      })
    return () => { current = false }
  }, [analysisRequest, updates, updatesLoading, memberId])

  const analysisCurrent = analysisResult?.request === analysisRequest && analysisResult.updates === updates
  const analysisLoading = updatesLoading || !analysisCurrent
  const analysis = analysisResult?.blockers ?? null
  const analysisError = analysisLoading ? '' : analysisResult.error
  const risks = analysisResult?.risks ?? null
  const openBlockers = analysis?.length ?? 0
  const openRisks = risks?.length ?? 0
  const priorityIssue = analysis?.find((item) => item.escalation_reason) ?? analysis?.[0] ?? risks?.[0]
  const latestAssignments = new Set()
  const onTrackUpdates = updates.filter((update) => {
    if (update.task_id != null) {
      const assignment = `${update.user_id}:${update.task_id}`
      if (latestAssignments.has(assignment)) return false
      latestAssignments.add(assignment)
    }
    return update.status?.trim().toLowerCase() === 'on track'
  })


  const questionOwner = newUpdate.user_id
  useEffect(() => {
    if (!questionOwner) return
    let live = true
    function load() {
      request('/sprint-agent/questions?member_id=' + questionOwner).then(items => {
        if (live) { setQuestions(items); setQuestionError('') }
      }).catch(err => { if (live) setQuestionError(err.message) })
    }
    load()
    const timer = setInterval(load, 30000)
    return () => { live = false; clearInterval(timer) }
  }, [questionOwner, updates, analysisRequest])

  const prompts = questions.filter(q => q.owner === memberId && q.needs_reply)
  const checklist = questions.find(q => q.owner === Number(questionOwner) && String(q.task_id) === newUpdate.task_id)
  const checked = newUpdate.checked ?? checklist?.checked ?? []
  const memberTasks = tasks.filter((task) => task.assignedTo === Number(newUpdate.user_id))
  const selectedTask = memberTasks.find((task) => String(task.id) === newUpdate.task_id)


  const completed = tasks.filter((task) => task.status === 'Done').length
  const historicalBlocked = updates.filter(isBlocked).length
  const progress = tasks.length ? Math.round((completed / tasks.length) * 100) : 0

  async function addTask(event) {
    event.preventDefault()

    if (!newTask.trim() || !newOwner) return

    try {
      await createTask({
        title: newTask.trim(),
        assigned_to: Number(newOwner),
        description: '',
        deadline: newDeadline || null
      })

      setNewTask('')
      setNewDeadline('')

      const refreshed = await loadData()

      if (refreshed) {
        setMessage('Task added. AI Agent notified the assigned member.')
      }

    } catch (error) {
      setMessage(`Task could not be added: ${error.message}`)
    }
  }


  async function changeStatus(id, status) {
    try {
      await updateTaskStatus(id, status)
      setAnalysisRequest((request) => request + 1)

      const refreshed = await loadData()

      if (refreshed) {
        setMessage('Task status updated successfully.')
      }

    } catch (error) {
      setMessage(`Status update failed: ${error.message}`)
    }
  }


  function changeUpdate(event) {
    const { name, value } = event.target
    setNewUpdate((current) => ({
      ...current,
      [name]: value,
      ...(name === 'task_id' ? { checked: undefined } : {}),
    }))
  }

  async function refreshUpdates() {
    setUpdatesLoading(true)
    setUpdatesError('')
    try {
      setUpdates(await getDailyUpdates(memberId))
    } catch (error) {
      setUpdatesError(error.message)
    } finally {
      setUpdatesLoading(false)
    }
  }

  async function submitUpdate(event) {
    event.preventDefault()
    if (submitPending.current || updatesLoading || !selectedTask) return

    const completedWork = newUpdate.completed_work.trim()
    const plannedWork = newUpdate.planned_work.trim()
    if (!completedWork || !plannedWork) {
      setMessage('Enter both completed and planned work.')
      return
    }

    submitPending.current = true
    setSubmitting(true)
    setMessage('')
    try {
      await createDailyUpdate({
        user_id: Number(newUpdate.user_id),
        task_id: selectedTask.id,
        checked: checklist ? checked : undefined,
        completed_work: completedWork,
        planned_work: plannedWork,
        blockers: newUpdate.blockers.trim(),
        status: newUpdate.status,
      })
      setNewUpdate((current) => ({ ...initialUpdate, user_id: current.user_id }))
      setMessage('Daily update saved.')
      await Promise.all([refreshUpdates(), loadData()])
    } catch (error) {
      setMessage(`Daily update could not be saved: ${error.message}`)
    } finally {
      submitPending.current = false
      setSubmitting(false)
    }
  }

  function analyzeBlockers() {
    setActiveTab('AI Agent')
    setMessage('')
    refreshUpdates()
  }


  const today = new Date().toLocaleDateString('sv-SE')
  const activeSprints = sprints.filter((sprint) => sprint.start_date <= today && sprint.end_date >= today)
  const currentSprint = activeSprints.length === 1 ? activeSprints[0] : null

  const assignmentUnread = assignments.filter(item => !item.read_at).length
  const followUp = useFollowUp(profile.id)
  const reminderUnread = followUp.latest?.items.filter(item => !item.read_at).length ?? 0
  const unread = messages.filter((m) => m.recipient_id === profile.id && !m.read_at).length + assignmentUnread + reminderUnread
  const alerts = (analysis?.filter((item) => item.needs_reply).length ?? 0) + openRisks
  const inboxTab = 'Follow-up'
  const navItems = isMember ? [
    { label: 'Tasks', icon: '✓' },
    { label: 'Daily Updates', icon: '◷' },
    { label: inboxTab, icon: '◉' },
  ] : [
    { label: 'Dashboard', icon: '▦' },
    { label: 'Sprints', icon: '◫' },
    { label: 'Tasks', icon: '✓' },
    { label: 'Documentation', icon: '▤' },
    { label: inboxTab, icon: '◉' },
    { label: 'AI Agent', icon: '✳' },
  ]

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">AI</div>
          <div>
            <strong>Project Assistant</strong>
            <span>SMART SPRINT MANAGEMENT</span>
          </div>
        </div>

        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace">
          <div className="workspace-icon">S</div>
          <div><strong>Scrum Project</strong><span>Development team</span></div>
        </div>

        <nav className="navigation">
          {navItems.map((item) => (
            <button
              key={item.label}
              className={`nav-item ${activeTab === item.label ? 'active' : ''}`}
              onClick={() => { setActiveTab(item.label); setMessage('') }}
            >
              <span className="nav-icon">{item.icon}</span>
              {isMember && item.label === 'Tasks' ? 'My tasks' : item.label}
              {item.label === inboxTab && unread > 0 && <span className="nav-count">{unread}</span>}
              {isMember && item.label === 'Daily Updates' && alerts + prompts.length > 0 && <span className="nav-count">{alerts + prompts.length}</span>}
              {item.label === 'AI Agent' && openBlockers + openRisks > 0 && (
                <span className="nav-count" aria-label={`${openBlockers} open blockers and ${openRisks} at-risk tasks`}>{openBlockers + openRisks}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="agent-status"><span className="status-dot" /> Prototype workspace</div>
          <div className="profile">
            <div className="avatar">{initials}</div>
            <div><strong>{profile.name}</strong><span>{isMember ? profile.department : 'Administrator'}</span></div>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">Workspace <span>/</span> {activeTab}</div>
          <button className="switch-profile" onClick={onSwitch}>
            <span className="top-avatar">{initials}</span> Profil değiştir
          </button>
        </header>

        <div className="page-content">
          <section className="welcome-row">
            <div>
              <div className="eyebrow">{isMember ? profile.name : 'SPRINT WORKSPACE'}</div>
              <h1>{activeTab === 'Dashboard' ? `Good day, ${profile.name}` : isMember && activeTab === 'Tasks' ? 'My tasks' : activeTab}</h1>
              {!isMember && <p>Track progress, understand blockers, and keep your team moving.</p>}
            </div>
            {!isMember && <div className="sprint-chip"><span>◷</span><div><strong>{currentSprint?.name || (activeSprints.length ? 'Active sprints' : 'Sprint planning')}</strong><small>{currentSprint ? `${currentSprint.start_date} – ${currentSprint.end_date}` : activeSprints.length ? `${activeSprints.length} sprints in progress` : 'No active sprint'}</small></div></div>}
          </section>

          {isMember && activeTab !== 'Daily Updates' && prompts.length > 0 && (
            <div className="notice" role="status">AI Agent · {prompts.length} sprint check-in(s) due today.{' '}
              <button className="text-button" onClick={() => setActiveTab('Daily Updates')}>Answer →</button>
            </div>
          )}
          {isMember && activeTab !== 'Daily Updates' && alerts > 0 && (
            <div className="notice" role="status">
              AI Agent · {alerts} {alerts === 1 ? 'issue needs' : 'issues need'} your attention.{' '}
              <button className="text-button" onClick={() => setActiveTab('Daily Updates')}>Review →</button>
            </div>
          )}

          {message && <div className="notice" role="status">{message}</div>}
          {assignmentUnread > 0 && activeTab !== inboxTab && (
            <div className="notice" role="status">AI Agent · {assignmentUnread} yeni görev bildirimi.{' '}
              <button className="text-button" onClick={() => { setActiveTab(inboxTab); setMessage('') }}>{inboxTab} →</button>
            </div>
          )}

          {activeTab === 'Dashboard' && (
            <>
              <section className="agent-spotlight" aria-labelledby="dashboard-agent">
                <div className="agent-heading">
                  <span className="agent-symbol" aria-hidden="true">✳</span>
                  <h2 id="dashboard-agent">AI Agent</h2>
                </div>
                <button onClick={analyzeBlockers} disabled={analysisLoading}>
                  {analysisError ? 'Retry analysis' : 'Analyze blockers'} <span aria-hidden="true">→</span>
                </button>
                <div className="agent-brief" role="status">
                  {analysisLoading ? 'Analyzing team updates…' : analysisError ? 'Blocker analysis unavailable.' : (
                    <>
                      <div className="agent-counts">
                        <span><strong>{openBlockers}</strong> Open blockers</span>
                        <span><strong>{openRisks}</strong> At risk</span>
                        <span><strong>{analysis.filter((item) => item.escalation_reason).length}</strong> Escalated</span>
                      </div>
                      <p>{priorityIssue ? (
                        <>
                          <strong>{priorityIssue.escalation_reason ? 'Manager action needed' : openBlockers ? 'Blocked' : 'At risk'}</strong>
                          {' · '}{priorityIssue.task_title || 'Untitled task'} · {priorityIssue.member_name}
                        </>
                      ) : 'No open blockers or risks in the latest updates.'}</p>
                    </>
                  )}
                </div>
              </section>

              <DailyBriefing compact />
              <section className="stats-grid">
                <article className="stat-card">
                  <div className="stat-top"><span>Total tasks</span><span className="stat-icon purple">▤</span></div>
                  <div className="stat-value">{tasks.length}</div>
                  <div className="stat-foot">Across all tasks</div>
                </article>
                <article className="stat-card">
                  <div className="stat-top"><span>Completed tasks</span><span className="stat-icon green">✓</span></div>
                  <div className="stat-value">{completed}</div>
                  <div className="stat-foot">Tasks marked as done</div>
                </article>
                <article className="stat-card">
                  <div className="stat-top"><span>Blocked updates (all time)</span><span className="stat-icon orange">!</span></div>
                  <div className="stat-value">{historicalBlocked}</div>
                  <div className="stat-foot">All recorded blocked updates</div>
                </article>
                <article className="stat-card">
                  <div className="stat-top"><span>Task completion</span><span className="stat-icon blue">↗</span></div>
                  <div className="stat-value">{progress}%</div>
                  <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
                </article>
              </section>

              <section className="panel updates-panel">
                <div className="panel-heading"><div><h2>Team daily updates</h2><p>Latest team progress</p></div></div>
                <UpdateList updates={updates.slice(0, 3)} loading={updatesLoading} error={updatesError} />
              </section>
            </>
          )}

          {activeTab === 'Sprints' && <SprintPlanner users={users} sprints={sprints} tasks={tasks} onChanged={loadData} />}

          {isMember && activeTab === 'Tasks' && (
            <section className="panel page-panel">
              <div className="panel-heading">
                <h2>Assigned to me · {tasks.length}</h2>
                <button className="text-button" onClick={() => setActiveTab('Daily Updates')}>Post an update →</button>
              </div>
              {!tasks.length && <p className="empty-state">No tasks assigned yet.</p>}
              <TaskList tasks={tasks} changeStatus={changeStatus} />
            </section>
          )}

          {!isMember && activeTab === 'Tasks' && (
            <section className="panel page-panel">
              <div className="panel-heading"><div><h2>Sprint tasks</h2><p>Create tasks and update their status.</p></div></div>
              <form className="task-form" onSubmit={addTask}>
                <label>Task title<input value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="e.g. Implement user registration" required /></label>
                <label>Deadline (optional)<input type="date" value={newDeadline} onChange={e => setNewDeadline(e.target.value)} /></label>
                <label>
  Responsible member
  <select
    value={newOwner}
    onChange={(e) => setNewOwner(e.target.value)}
    required
  >
    <option value="" disabled>Select member</option>

    {users.map((user) => (
      <option key={user.id} value={user.id}>
        {user.name} · {user.department}
      </option>
    ))}
  </select>
</label>
                <button className="primary-button" type="submit">+ Add task</button>
              </form>
              <TaskList tasks={tasks} changeStatus={changeStatus} />
              <TaskDependencyEditor tasks={tasks} onSaved={async () => {
                await Promise.all([loadData(), refreshUpdates()])
              }} />
            </section>
          )}

          {isMember && activeTab === 'Daily Updates' && (
            <section className="content-grid updates-page-grid daily-updates-layout">
              <div className="daily-updates-stack">
                {questionError && <p role="alert">Sprint questions unavailable · {questionError}</p>}
                {prompts.length > 0 && <section className="panel plan-editor">
                  <div className="panel-heading"><h2>✳ Daily sprint check-in</h2></div>
                  {prompts.map(q => <div className="plan-item" key={q.task_id}>
                    <strong>{q.title}</strong><p>{q.question}</p>
                    <button className="text-button" disabled={submitting} onClick={() => {
                      if (newUpdate.task_id !== String(q.task_id)) setNewUpdate({ ...initialUpdate, user_id: questionOwner, task_id: String(q.task_id) })
                      document.getElementById('daily-answer')?.scrollIntoView({ behavior: 'smooth' })
                    }}>Answer →</button>
                  </div>)}
                </section>}
                {risks?.map((risk) => (
                  <div className="notice" key={risk.update_id}>
                    <strong>AI Agent · {risk.task_title}</strong>
                    <p>{risk.blocker || 'This task is at risk.'}</p>
                    <button className="text-button" onClick={() => setNewUpdate({ ...initialUpdate, user_id: questionOwner, task_id: String(risk.task_id) })}>Update this task →</button>
                  </div>
                ))}
                {(openBlockers > 0 || analysisError) && (
                <article className="panel page-panel">
                  <div className="panel-heading"><div><h2>AI Agent · My follow-ups</h2></div></div>
                  {analysisLoading && !analysis && <p className="empty-state" role="status">Loading questions…</p>}
                  {analysisError && <p role="alert">Could not load questions. {analysisError}</p>}
                  {analysis && newUpdate.user_id && !analysis.some((item) => (String(item.user_id) === newUpdate.user_id || String(item.dependency?.owner_id) === newUpdate.user_id)) && <p className="empty-state">No open blocker questions for this member.</p>}
                  {analysis?.filter((item) => String(item.user_id) === newUpdate.user_id).map((item) => (
                    <BlockerQuestion key={item.blocker_id} item={item} onSaved={() => setAnalysisRequest((request) => request + 1)} />
                  ))}
                  {analysis?.filter((item) => String(item.dependency?.owner_id) === newUpdate.user_id).map((item) => (
                    <DependencyQuestion key={`${item.blocker_id}-${item.dependency.task_id}`} item={item} onSaved={() => setAnalysisRequest((request) => request + 1)} />
                  ))}

                </article>
                )}
                <article className="panel page-panel">
                  <div className="panel-heading"><div><h2>Submit daily update</h2><p>Share your progress and blockers.</p></div></div>
                  <form id="daily-answer" className="update-form" onSubmit={submitUpdate}>
                    <label className="task-form" style={{ gridTemplateColumns: 'minmax(0, 1fr)', marginBottom: 0 }}>Assigned task
                      <select name="task_id" value={selectedTask ? newUpdate.task_id : ''} onChange={changeUpdate} disabled={submitting || !memberTasks.length} required>
                        <option value="" disabled>
                          {memberTasks.length ? 'Select task' : 'No tasks assigned'}
                        </option>
                        {memberTasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
                      </select>
                    </label>
                    {checklist && <fieldset className="plan-item" disabled={submitting}>
                      <legend>✳ AI Agent · {checked.length}/{checklist.checks.length} confirmed</legend>
                      <p>{checklist.question || 'Review completed work'}</p>
                      {checklist.checks.map((check, i) => <label className="check-line" key={i}>
                        <input type="checkbox" checked={checked.includes(i)} onChange={e => setNewUpdate({
                          ...newUpdate, checked: e.target.checked ? [...checked, i] : checked.filter(n => n !== i),
                        })} />{check}
                      </label>)}
                      <small>Keep earlier completed items checked. All items checked with On Track marks this task Done.</small>
                    </fieldset>}
                    <label>What did you complete today?
                      <textarea name="completed_work" value={newUpdate.completed_work} onChange={changeUpdate} disabled={submitting} rows="3" required />
                    </label>
                    <label>What will you work on next?
                      <textarea name="planned_work" value={newUpdate.planned_work} onChange={changeUpdate} disabled={submitting} rows="3" required />
                    </label>
                    <label>What is the risk or blocker?
                      <textarea name="blockers" required={Boolean(checklist && newUpdate.status !== 'On Track')} value={newUpdate.blockers} onChange={changeUpdate} disabled={submitting} rows="2" />
                    </label>
                    <label className="task-form" style={{ gridTemplateColumns: 'minmax(0, 1fr)', marginBottom: 0 }}>Current status
                      <select name="status" value={newUpdate.status} onChange={changeUpdate} disabled={submitting}>
                        {Object.keys(updateStatuses).map((status) => <option key={status}>{status}</option>)}
                      </select>
                    </label>
                    <small>At Risk means work can continue. Blocked means work cannot continue.</small>
                    <button className="primary-button" type="submit" disabled={submitting || updatesLoading || !selectedTask}>
                      {submitting ? 'Saving…' : 'Submit update →'}
                    </button>
                  </form>
                </article>
              </div>
              <article className="panel page-panel">
                <div className="panel-heading"><div><h2 id="recent-daily-updates">Recent updates</h2><p>My updates</p></div></div>
                <div className="daily-updates-recent-list" role="region" aria-labelledby="recent-daily-updates" tabIndex={0}>
                  <UpdateList updates={updates} loading={updatesLoading} error={updatesError} retry={refreshUpdates} />
                </div>
              </article>
            </section>
          )}

          {activeTab === 'Documentation' && <ProjectDocumentation sprints={sprints} />}

          {activeTab === inboxTab && (
            <div className="daily-updates-stack">
              <AssignmentInbox items={assignments} profile={profile} onChanged={answered => {
                refreshChat()
                if (answered) {
                  setMessage('Yanıtın yöneticiye iletildi.')
                  loadData()
                }
              }} />
              <DirectMessages profile={profile} people={people} messages={messages} error={chatError} refresh={refreshChat} />
              <FollowUpInbox recipient={profile} inbox={followUp} onOpen={() => {
                if (!isMember) return analyzeBlockers()
                setActiveTab('Daily Updates')
                setMessage('')
                refreshUpdates()
              }} />
            </div>
          )}

          {activeTab === 'AI Agent' && (
            <section className="content-grid agent-overview">
              <DailyBriefing />
              <div className="agent-overview-actions">
                <button className="primary-button" type="button" onClick={analyzeBlockers} disabled={analysisLoading}>
                  {analysisLoading ? 'Refreshing…' : 'Refresh analysis'}
                </button>
              </div>
              <article className="panel agent-status-panel">
                <div className="panel-heading"><div><h2>Blockers</h2></div></div>
                {analysisError && <div className="notice" role="alert">Blocker analysis failed: {analysisError}</div>}
                {analysisLoading && !analysis && <p className="empty-state" role="status">Analyzing blockers…</p>}
                {analysis?.length === 0 && <p className="empty-state">No blockers in the latest daily updates.</p>}
                {analysis?.map((item) => (
                  <div className="agent-insight" key={item.update_id}>
                    <span className="insight-label">{item.member_name}{item.update_date && ` · ${item.update_date}`}</span>
                    <h3>{item.task_title || 'Task unavailable'}</h3>
                    <p><strong>Blocker:</strong> {item.blocker || 'No details provided.'}</p>
                  </div>
                ))}
              </article>
              <article className="panel agent-status-panel agent-at-risk">
                <div className="panel-heading"><div><h2>At Risk</h2></div></div>
                {analysisLoading && !risks && <p className="empty-state" role="status">Loading risks…</p>}
                {analysisError && <p className="empty-state">Could not load risks. Run the analysis again to retry.</p>}
                {risks?.length === 0 && <p className="empty-state">No current risks reported.</p>}
                {risks?.map((item) => (
                  <div className="agent-insight" key={item.update_id}>
                    <span className="insight-label">{item.member_name}{item.update_date && ` · ${item.update_date}`}</span>
                    <h3>{item.task_title || 'Task unavailable'}</h3>
                    <p><strong>Risk:</strong> {item.blocker || 'No details provided.'}</p>
                    {item.planned_work && <p><strong>Planned:</strong> {item.planned_work}</p>}
                    {item.dependency_title && <p><strong>Depends on:</strong> {item.dependency_title}{item.dependency_owner && ` · ${item.dependency_owner}`}</p>}
                  </div>
                ))}
              </article>
              <article className="panel agent-status-panel agent-on-track">
                <div className="panel-heading"><div><h2>On Track</h2></div></div>
                {updatesLoading && updates.length === 0 && <p className="empty-state" role="status">Loading updates…</p>}
                {!updatesLoading && updatesError && <p className="empty-state" role="alert">Could not load updates: {updatesError}</p>}
                {!updatesLoading && !updatesError && onTrackUpdates.length === 0 && <p className="empty-state">No current updates marked On Track.</p>}
                {onTrackUpdates.map((item) => (
                  <div className="agent-insight" key={item.id}>
                    <span className="insight-label">{item.member_name}{item.update_date && ` · ${item.update_date}`}</span>
                    <h3>{item.task_title || 'Task unavailable'}</h3>
                    {item.completed_work && <p><strong>Completed:</strong> {item.completed_work}</p>}
                    {item.planned_work && <p><strong>Next:</strong> {item.planned_work}</p>}
                  </div>
                ))}
              </article>
              <article className="panel agent-manager-summary">
                <div className="panel-heading"><div><h2>Manager summary</h2><p>Blocked tasks and who to follow up with</p></div></div>
                {analysisLoading && !analysis && <p className="empty-state" role="status">Preparing summary…</p>}
                {analysisError && <p className="empty-state">Summary unavailable. Run the analysis again to retry.</p>}
                {analysis?.length === 0 && <p className="empty-state">No follow-up needed for the latest updates.</p>}
                {analysis?.map((item) => (
                  <div className="agent-insight" key={item.update_id}>
                    <h3>{item.task_title || 'Task unavailable'}</h3>
                    <p><strong>Blocker:</strong> {item.blocker || 'No details provided.'}</p>
                    {item.escalation_reason ? (
                      <>
                        <p><strong>Escalated:</strong> {item.escalation_reason}</p>
                        {item.response && <p><strong>Owner response:</strong> {item.response.note}</p>}
                        <p><strong>Suggested follow-up:</strong> {item.follow_up_with || item.member_name}. {item.next_step}</p>
                      </>
                    ) : item.response ? (
                      <>
                        <p><strong>Team follow-up:</strong> {item.response.note}</p>
                        <p><strong>Check-in date:</strong> {item.response.check_in_date}</p>
                      </>
                    ) : (
                      <p><strong>Awaiting response from:</strong> {item.member_name}</p>
                    )}
                    {item.dependency && (
                      <>
                        <p><strong>Depends on:</strong> {item.dependency.task_title} · {item.dependency.owner_name || 'Unassigned'}</p>
                        {item.dependency.reply ? (
                          <>
                            <p><strong>Dependency reply:</strong> {item.dependency.reply.note}</p>
                            {item.dependency.reply.expected_date && <p><strong>Expected completion:</strong> {item.dependency.reply.expected_date}</p>}
                          </>
                        ) : <p>{item.dependency.owner_name ? 'Awaiting dependency owner’s reply.' : 'Assign the dependency task to route a question.'}</p>}
                      </>
                    )}
                    {item.task_id && <DependencySuggestion key={item.update_id} item={item} onApplied={async () => {
                      await Promise.all([loadData(), refreshUpdates()])
                    }} />}

                    <BlockerTracking key={item.blocker_id} item={item} onResolved={() => {
                      setAnalysisRequest((request) => request + 1)
                      setMessage('Blocker resolved. The original update remains in the archive.')
                    }} />
                  </div>
                ))}
              </article>
            </section>
          )}

          <footer className="footer">AI Project Assistant <span>·</span> Academic prototype</footer>
        </div>
      </main>
    </div>
  )
}

function TaskList({ tasks, changeStatus }) {
  return (
    <div className="task-list">
      {tasks.map((task) => (
        <div className="task-row" key={task.id}>
          <div className={`task-check ${task.status === 'Done' ? 'checked' : ''}`}>{task.status === 'Done' ? '✓' : '○'}</div>
          <div className="task-info"><strong>{task.title}</strong><span>{task.owner}{task.sprintName && ` · ${task.sprintName}`}</span></div>
          <select className={`status-select ${task.status.toLowerCase().replace(' ', '-')}`} value={task.status} onChange={(e) => changeStatus(task.id, e.target.value)} aria-label={`Status for ${task.title}`}><option>To Do</option><option>In Progress</option><option>Done</option></select>
        </div>
      ))}
    </div>
  )
}




function ProjectDocumentation({ sprints }) {
  const initialNote = { category: 'Scope', title: '', details: '' }
  const [note, setNote] = useState(initialNote)
  const [showNote, setShowNote] = useState(false)
  const [markdownText, setMarkdownText] = useState('')
  const [archive, setArchive] = useState([])
  const [requestId, setRequestId] = useState(0)
  const [loadedId, setLoadedId] = useState(-1)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const loading = loadedId !== requestId

  useEffect(() => {
    let current = true
    getProjectDocumentation()
      .then(({ markdown, archive }) => {
        if (!current) return
        setMarkdownText(markdown)
        setArchive(archive)
        setLoadError('')
      })
      .catch((error) => {
        if (current) setLoadError(error.message)
      })
      .finally(() => {
        if (current) setLoadedId(requestId)
      })
    return () => { current = false }
  }, [requestId])

  function changeNote(event) {
    const { name, value } = event.target
    setNote((current) => ({ ...current, [name]: value }))
    setSaveError('')
  }

  async function addNote(event) {
    event.preventDefault()
    if (saving || !note.title.trim() || !note.details.trim()) return
    setSaving(true)
    setSaveError('')
    try {
      await createProjectDocumentationNote(note)
      setNote(initialNote)
      setShowNote(false)
      setRequestId((id) => id + 1)
    } catch (error) {
      setSaveError(error.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="panel page-panel documentation-panel">
      <div className="documentation-actions">
        <button className="primary-button" type="button" onClick={() => downloadMarkdown(markdownText, 'scrum-project-documentation.md')} disabled={loading || !!loadError || !markdownText}>Download Markdown</button>
        <button className="text-button" type="button" onClick={() => setRequestId((id) => id + 1)} disabled={loading}>Refresh document</button>
        <button className="text-button" type="button" aria-expanded={showNote} aria-controls="documentation-note" onClick={() => setShowNote((shown) => !shown)}>
          {showNote ? 'Close note form' : 'Add project note'}
        </button>
      </div>
      <div id="documentation-note" hidden={!showNote}>
        <form className="update-form follow-up-form documentation-note" onSubmit={addNote}>
          <label>Category
            <select name="category" value={note.category} onChange={changeNote} disabled={saving}>
              {['Scope', 'Decision', 'Milestone', 'Risk', 'Lesson'].map((category) => <option key={category}>{category}</option>)}
            </select>
          </label>
          <label>Title<textarea name="title" value={note.title} onChange={changeNote} maxLength={160} rows="1" disabled={saving} required /></label>
          <label>Details<textarea name="details" value={note.details} onChange={changeNote} maxLength={4000} rows="4" disabled={saving} required /></label>
          <button className="primary-button" type="submit" disabled={saving || !note.title.trim() || !note.details.trim()}>{saving ? 'Saving…' : 'Add note'}</button>
          {saveError && <p role="alert">Could not save note: {saveError}</p>}
        </form>
      </div>
      {loading && <p className="empty-state" role="status">Preparing document…</p>}
      {!loading && loadError && <p role="alert">Could not load document: {loadError}</p>}
      {!loading && !loadError && (
        <>
          <DocumentationArchive days={archive} />
          <details className="documentation-section documentation-day">
            <summary><strong>Current project document</strong></summary>
            <DocumentationPreview markdown={markdownText} />
          </details>
          <DocumentationReports sprints={sprints} />
        </>
      )}
    </section>
  )
}



function DocumentationReports({ sprints }) {
  const [kind, setKind] = useState('sprint')
  const [sprintId, setSprintId] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [generating, setGenerating] = useState(false)

  async function generateReport(event) {
    event.preventDefault()
    if (generating) return
    setReport(null)
    setError('')
    setGenerating(true)
    try {
      const result = await getDocumentationReport(kind, start, end, sprintId)
      setReport({
        markdown: result.markdown,
        name: kind === 'sprint' ? (sprintId ? `sprint-${sprintId}-report.md` : `sprint-report-${start}-${end}.md`) : 'project-closeout-report.md',
      })
    } catch (error) {
      setError(error.message)
    } finally {
      setGenerating(false)
    }
  }

  return (
    <section className="documentation-section">
      <h2>Generate a report</h2>
      <form className="update-form follow-up-form documentation-note" onSubmit={generateReport}>
        <label>Report type
          <select value={kind} onChange={(event) => { setKind(event.target.value); setReport(null); setError('') }} disabled={generating}>
            <option value="sprint">Sprint end</option>
            <option value="project">Project closeout</option>
          </select>
        </label>
        {kind === 'sprint' && (
          <label>Sprint
            <select value={sprintId} onChange={(event) => { setSprintId(event.target.value); setReport(null); setError('') }} disabled={generating}>
              <option value="">Custom date range</option>
              {sprints.map((sprint) => <option key={sprint.id} value={sprint.id}>{sprint.name} · {sprint.start_date} – {sprint.end_date}</option>)}
            </select>
          </label>
        )}
        {kind === 'sprint' && !sprintId && (
          <div className="documentation-dates">
            <label>Start date<input type="date" value={start} max={end || undefined} onChange={(event) => { setStart(event.target.value); setReport(null) }} disabled={generating} required /></label>
            <label>End date<input type="date" value={end} min={start || undefined} onChange={(event) => { setEnd(event.target.value); setReport(null) }} disabled={generating} required /></label>
          </div>
        )}
        <button className="primary-button" type="submit" disabled={generating}>{generating ? 'Generating…' : 'Generate report'}</button>
        {error && <p role="alert">Could not generate report: {error}</p>}
      </form>
      {report && (
        <>
          <button className="primary-button" type="button" onClick={() => downloadMarkdown(report.markdown, report.name)}>Download report</button>
          <DocumentationPreview markdown={report.markdown} />
        </>
      )}
    </section>
  )
}

function DocumentationArchive({ days }) {
  return (
    <section className="documentation-section">
      <h2>Daily archive</h2>
      {days.length === 0 && <p>No daily updates or project notes recorded.</p>}
      {days.map((day) => (
        <details className="documentation-day" key={day.date}>
          <summary>
            <strong>{day.date ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(day.date)) : 'Date unavailable'}</strong>
            <span>{day.updates.length} updates · {day.notes.length} notes</span>
          </summary>
          <UpdateList updates={day.updates} loading={false} />
          {day.notes.map((note) => (
            <article className="documentation-day-note" key={note.id}>
              <strong>{note.title}</strong> <span>{note.category}</span>
              <p>{note.details}</p>
            </article>
          ))}
        </details>
      ))}
    </section>
  )
}

function downloadMarkdown(markdown, filename) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}


function DocumentationPreview({ markdown }) {
  const sections = []
  let list = null
  for (const line of markdown.split('\n')) {
    if (line.startsWith('- ')) {
      if (!list) {
        list = { type: 'list', items: [] }
        sections.push(list)
      }
      list.items.push({ text: line.slice(2), details: [] })
    } else if (line.startsWith('  - ') && list?.items.length) {
      list.items.at(-1).details.push(line.slice(4))
    } else {
      list = null
      if (line.startsWith('### ')) sections.push({ type: 'subheading', text: line.slice(4) })
      else if (line.startsWith('## ')) sections.push({ type: 'heading', text: line.slice(3) })
      else if (line.startsWith('# ')) sections.push({ type: 'title', text: line.slice(2) })
      else if (line.trim()) sections.push({ type: 'paragraph', text: line })
    }
  }

  function inline(text) {
    const unescape = (value) => value.replace(/\\(.)/g, '$1')
    return text.split(/((?<!\\)\*\*(?:\\.|[^*])+\*\*)/g).map((part, index) =>
      index % 2 ? <strong key={index}>{unescape(part.slice(2, -2))}</strong> : unescape(part)
    )
  }

  return (
    <article className="documentation-preview" aria-label="Project document preview">
      {sections.map(({ type, text, items }, index) => {
        switch (type) {
          case 'title':
            return <h2 key={index}>{inline(text)}</h2>
          case 'heading':
            return <h3 key={index}>{inline(text)}</h3>
          case 'subheading':
            return <h4 key={index}>{inline(text)}</h4>
          case 'list':
            return (
              <ul key={index}>
                {items.map((item, itemIndex) => (
                  <li key={itemIndex}>{inline(item.text)}
                    {item.details.length > 0 && (
                      <ul>{item.details.map((detail, detailIndex) => <li key={detailIndex}>{inline(detail)}</li>)}</ul>
                    )}
                  </li>
                ))}
              </ul>
            )
          default:
            return <p key={index}>{inline(text)}</p>
        }
      })}
    </article>
  )
}





function DirectMessages({ profile, people, messages, error, refresh }) {
  const contacts = people.filter((person) => person.id !== profile.id)
  const [contactId, setContactId] = useState(null)
  const [drafts, setDrafts] = useState({})
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState('')
  const thread = messages.filter((m) => m.sender_id === contactId || m.recipient_id === contactId)
  const draft = drafts[contactId] || ''
  const lastId = thread.at(-1)?.id
  const history = useRef(null)

  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [contactId, lastId])

  async function openChat(id) {
    setContactId(id)
    setFailure('')
    const unread = messages.filter((m) => m.sender_id === id && !m.read_at)
    if (!unread.length) return
    try {
      await markMessagesRead(profile.id, id, unread.at(-1).id)
      refresh()
    } catch (err) { setFailure(err.message) }
  }

  async function submit(event) {
    event.preventDefault()
    if (!draft.trim() || sending || !contactId) return
    setSending(true)
    setFailure('')
    try {
      await sendMessage({ sender_id: profile.id, recipient_id: contactId, body: draft.trim() })
      setDrafts((current) => ({ ...current, [contactId]: '' }))
      refresh()
    } catch (err) { setFailure(err.message) }
    finally { setSending(false) }
  }

  return (
    <section className="panel page-panel chat">
      <div className="panel-heading"><h2>Direct messages</h2></div>
      <div className="contacts">
        {contacts.map((person) => {
          const count = messages.filter((m) => m.sender_id === person.id && !m.read_at).length
          return <button key={person.id} aria-pressed={person.id === contactId} onClick={() => openChat(person.id)}>
            {person.name} {count > 0 && <span className="nav-count">{count} new</span>}
          </button>
        })}
      </div>
      {(error || failure) && <p role="alert">{error || failure}</p>}
      {!contactId ? <p className="empty-state">Select a teammate to start a conversation.</p> : (
        <>
          <div ref={history} className="chat-history" role="log">
            {!thread.length && <p className="empty-state">No messages yet.</p>}
            {thread.map((m) => (
              <div className={m.sender_id === profile.id ? 'outgoing' : 'incoming'} key={m.id}>
                {m.body}
                <small>{new Date(m.sent_at.replace(' ', 'T') + 'Z').toLocaleString()}
                  {m.sender_id === profile.id && (m.read_at ? ' · Read' : ' · Sent')}
                </small>
              </div>
            ))}
          </div>
          {thread.some((m) => m.sender_id === contactId && !m.read_at) &&
            <button className="text-button" onClick={() => openChat(contactId)}>Mark as read</button>}
          <form className="update-form" onSubmit={submit}>
            <textarea aria-label="Message" placeholder="Write a message…" rows="2" maxLength={2000} disabled={sending}
              value={draft} onChange={(e) => setDrafts({ ...drafts, [contactId]: e.target.value })} />
            <button className="primary-button" disabled={sending || !draft.trim()}>{sending ? 'Sending…' : 'Send →'}</button>
          </form>
        </>
      )}
    </section>
  )
}

function useFollowUp(recipientId) {
  const [inbox, setInbox] = useState(null)
  const [reading, setReading] = useState(null)
  const [readError, setReadError] = useState('')
  const latest = inbox?.recipientId === recipientId ? inbox : null

  useEffect(() => {
    if (!recipientId) return
    let current = true
    async function load() {
      try {
        const items = await getFollowUpNotifications(recipientId)
        if (current) setInbox({ recipientId, items, error: '' })
      } catch (error) {
        if (current) setInbox({ recipientId, items: [], error: error.message })
      }
    }
    load()
    const timer = setInterval(load, 30000)
    return () => { current = false; clearInterval(timer) }
  }, [recipientId])

  async function markRead(id) {
    setReading(id)
    setReadError('')
    try {
      const { read_at } = await readFollowUpNotification(id, recipientId)
      setInbox((current) => current?.recipientId === recipientId ? {
        ...current,
        items: current.items.map((item) => item.id === id ? { ...item, read_at } : item),
      } : current)
    } catch (error) {
      setReadError(error.message)
    } finally {
      setReading(null)
    }
  }

  return { latest, reading, readError, markRead }
}

function FollowUpInbox({ recipient, inbox, onOpen }) {
  const { latest, reading, readError, markRead } = inbox
  return (
    <section className="panel page-panel documentation-panel">
      <div className="panel-heading"><div><h2>Follow-up inbox</h2><p>{recipient.role === 'manager' ? 'Reminders and escalations generated while the backend runs.' : 'AI Agent reminders for your tasks and dependencies.'}</p></div></div>
      <p>{recipient.name} · {recipient.department}</p>
      {!latest && <p className="empty-state" role="status">Loading inbox…</p>}
      {latest?.error && <p role="alert">Could not load inbox: {latest.error}</p>}
      {readError && <p role="alert">Could not mark as read: {readError}</p>}
      {latest && !latest.error && latest.items.length === 0 && <p className="empty-state">No scheduled notifications for this user.</p>}
      {latest?.items.map((item) => (
        <article key={item.id} className="agent-insight">
          <span className="insight-label">{item.notification_date} · {item.read_at ? 'Read' : 'Unread'}</span>
          <h3>{item.task_title}</h3>
          <p>{item.message}</p>
          <div className="documentation-actions">
            <button type="button" className="text-button" onClick={onOpen}>{recipient.role === 'manager' ? 'Open AI Agent' : 'Open blocker questions'}</button>
            {!item.read_at && <button type="button" className="text-button" disabled={reading !== null} onClick={() => markRead(item.id)}>Mark as read</button>}
          </div>
        </article>
      ))}
    </section>
  )
}


function SprintPlanner({ sprints, tasks, users, onChanged }) {
  const initialDraft = { name: '', goal: '', start_date: '', end_date: '' }
  const [draft, setDraft] = useState(initialDraft)
  const [taskId, setTaskId] = useState('')
  const [sprintId, setSprintId] = useState('')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  function changeDraft(event) {
    const { name, value } = event.target
    setDraft((current) => ({ ...current, [name]: value }))
  }

  async function save(event, action, success) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setFeedback('')
    setError('')
    try {
      await action()
      const refreshed = await onChanged()
      setFeedback(refreshed ? success : 'Saved. Reload the page to see the change.')
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  function selectTask(event) {
    const id = event.target.value
    setTaskId(id)
    setSprintId(String(tasks.find((task) => String(task.id) === id)?.sprintId ?? ''))
  }

  return (
    <>
      <section className="sprint-layout">
        <details className="panel compact-sprint" open={!sprints.length}>
          <summary>+ Create sprint</summary>
          <form className="update-form follow-up-form" onSubmit={(event) => save(event, async () => {
            await createSprint(draft)
            setDraft(initialDraft)
          }, 'Sprint created.')}>
            <label>Name<textarea name="name" value={draft.name} onChange={changeDraft} maxLength={120} rows="1" required disabled={pending} /></label>
            <label>Goal<textarea name="goal" value={draft.goal} onChange={changeDraft} maxLength={1000} rows="2" disabled={pending} /></label>
            <div className="documentation-dates">
              <label>Start date<input type="date" name="start_date" value={draft.start_date} onChange={changeDraft} max={draft.end_date || undefined} required disabled={pending} /></label>
              <label>End date<input type="date" name="end_date" value={draft.end_date} onChange={changeDraft} min={draft.start_date || undefined} required disabled={pending} /></label>
            </div>
            <button className="primary-button" type="submit" disabled={pending || !draft.name.trim()}>Create sprint</button>
          </form>
        </details>
        <PlanEditor users={users} sprints={sprints} onChanged={onChanged} />
        <details className="panel compact-sprint">
          <summary>Assign an existing task or move to backlog</summary>
          <form className="update-form follow-up-form" onSubmit={(event) => save(event, () => assignTaskSprint(Number(taskId), sprintId ? Number(sprintId) : null), 'Task assignment saved.')}>
            <label>Task
              <select value={taskId} onChange={selectTask} required disabled={pending}>
                <option value="" disabled>Select task</option>
                {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
              </select>
            </label>
            <label>Sprint
              <select value={sprintId} onChange={(event) => setSprintId(event.target.value)} disabled={pending || !taskId}>
                <option value="">Backlog (no sprint)</option>
                {sprints.map((sprint) => <option key={sprint.id} value={sprint.id}>{sprint.name}</option>)}
              </select>
            </label>
            <button className="primary-button" type="submit" disabled={pending || !taskId}>Save assignment</button>
          </form>
        </details>
      </section>
      {feedback && <div className="notice" role="status">{feedback}</div>}
      {error && <div className="notice" role="alert">{error}</div>}
      <section className="panel page-panel documentation-panel">
        <div className="panel-heading"><h2>Sprint plan</h2></div>
        {sprints.length === 0 && <p className="empty-state">No sprints created.</p>}
        {sprints.map((sprint) => {
          const members = tasks.filter((task) => task.sprintId === sprint.id)
          return (
            <details className="documentation-day" key={sprint.id}>
              <summary><strong>{sprint.name}</strong> <span>{sprint.start_date} → {sprint.end_date} · {members.length} tasks</span></summary>
              {sprint.goal && <p>{sprint.goal}</p>}
              {members.length ? (
                <ul>{members.map((task) => {
                  const dependency = tasks.find((item) => item.id === task.dependsOn)
                  return <li key={task.id}>{task.title} · {task.ownerName} · {task.status}{dependency && ` · Depends on ${dependency.title}`}</li>
                })}</ul>
              ) : <p className="empty-state">No tasks assigned.</p>}
            </details>
          )
        })}
      </section>
    </>
  )
}


function TaskDependencyEditor({ tasks, onSaved }) {
  const [taskId, setTaskId] = useState('')
  const [dependencyId, setDependencyId] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const task = tasks.find((item) => String(item.id) === taskId)

  function selectTask(event) {
    const id = event.target.value
    setTaskId(id)
    setDependencyId(String(tasks.find((item) => String(item.id) === id)?.dependsOn ?? ''))
    setFeedback('')
    setError('')
  }

  async function save(event) {
    event.preventDefault()
    if (!task || saving) return
    setSaving(true)
    setFeedback('')
    setError('')
    try {
      await setTaskDependency(task.id, dependencyId ? Number(dependencyId) : null)
      await onSaved()
      setFeedback('Dependency saved.')
    } catch (error) {
      setError(error.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="documentation-section">
      <h2>Task dependency</h2>
      <form className="update-form follow-up-form documentation-note" onSubmit={save}>
        <label>Task
          <select value={taskId} onChange={selectTask} disabled={saving} required>
            <option value="" disabled>Select task</option>
            {tasks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <label>Depends on
          <select value={dependencyId} onChange={(event) => { setDependencyId(event.target.value); setFeedback(''); setError('') }} disabled={!task || saving}>
            <option value="">No dependency</option>
            {tasks.filter((item) => item.id !== task?.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <button className="primary-button" type="submit" disabled={!task || saving}>{saving ? 'Saving…' : 'Save dependency'}</button>
        {feedback && <p role="status">{feedback}</p>}
        {error && <p role="alert">Could not save dependency: {error}</p>}
      </form>
    </section>
  )
}


function DependencySuggestion({ item, onApplied }) {
  const [suggestion, setSuggestion] = useState(null)
  const [pending, setPending] = useState(false)
  const [approved, setApproved] = useState(false)
  const [error, setError] = useState('')

  async function analyze() {
    if (pending) return
    setPending(true)
    setError('')
    setSuggestion(null)
    setApproved(false)
    try {
      setSuggestion(await suggestDependency(item.blocker_id))
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  async function apply() {
    if (pending || approved || !suggestion?.task_id) return
    setPending(true)
    setError('')
    try {
      await approveDependencyQuestion(item.blocker_id, {
        update_id: suggestion.update_id,
        task_id: suggestion.task_id,
        question: suggestion.question,
      })
      setApproved(true)
      await onApplied()
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="documentation-section">
      <button className="text-button" type="button" onClick={analyze} disabled={pending}>
        {pending ? 'Working…' : 'Suggest dependency with AI'}
      </button>
      <p>When configured, GroqCloud receives this blocker text and candidate task titles.</p>
      {item.dependency?.question && <p><strong>Saved question:</strong> {item.dependency.question}</p>}
      {error && <p role="alert">{error}</p>}
      {suggestion && (
        <div role="status">
          <p><strong>{suggestion.source === 'groq' ? 'GroqCloud suggestion' : 'Local rule-based suggestion'}</strong></p>
          {suggestion.task_title && <p><strong>Suggested dependency:</strong> {suggestion.task_title}</p>}
          {suggestion.diagnostic && <p><strong>GroqCloud status:</strong> {suggestion.diagnostic}</p>}
          <p>{suggestion.reason}</p>
          {approved && <p>Saved in Blocker questions for the assigned member.</p>}
          <p><strong>Suggested question:</strong> {suggestion.question}</p>
          {suggestion.task_id && <button className="primary-button" type="button" onClick={apply} aria-disabled={pending || approved}>{approved ? 'Question saved' : 'Approve and show question'}</button>}
        </div>
      )}
    </div>
  )
}


function DependencyQuestion({ item, onSaved }) {
  const { dependency } = item
  const [note, setNote] = useState(dependency.reply?.note ?? '')
  const [expected, setExpected] = useState(dependency.reply?.expected_date ?? '')
  const [needsManager, setNeedsManager] = useState(Boolean(dependency.reply?.needs_manager))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await saveDependencyReply(item.blocker_id, {
        user_id: dependency.owner_id,
        dependency_task_id: dependency.task_id,
        note: note.trim(),
        expected_date: expected || null,
        needs_manager: needsManager,
      })
      onSaved()
    } catch (error) {
      setError(error.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="agent-insight">
      <h3>{dependency.task_title}</h3>
      <p>{dependency.owner_name}, {dependency.question || 'what is still needed for this task and when can it be ready?'}</p>
      <p><strong>Waiting task:</strong> {item.task_title}{item.blocker && ` · ${item.blocker}`}</p>
      {dependency.reply && <p role="status">Dependency reply saved.</p>}
      <form className="update-form follow-up-form" onSubmit={save}>
        <label>Update<textarea value={note} onChange={(event) => setNote(event.target.value)} rows="2" maxLength={2000} disabled={saving} required /></label>
        <label>Expected completion<input type="date" value={expected} onChange={(event) => setExpected(event.target.value)} disabled={saving} required={!needsManager} /></label>
        <label><span><input style={{ width: 'auto' }} type="checkbox" checked={needsManager} onChange={(event) => setNeedsManager(event.target.checked)} disabled={saving} /> Manager support needed</span></label>
        <button className="primary-button" type="submit" disabled={saving || !note.trim()}>{saving ? 'Saving…' : 'Save dependency reply'}</button>
        {error && <p role="alert">Could not save reply: {error}</p>}
      </form>
    </div>
  )
}


function BlockerQuestion({ item, onSaved }) {
  const [decision, setDecision] = useState(item.response?.decision ?? '')
  const [note, setNote] = useState(item.response?.note ?? '')
  const [checkIn, setCheckIn] = useState(item.response?.check_in_date ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function submitResponse(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await saveBlockerResponse(item.blocker_id, {
        user_id: item.user_id,
        decision,
        note: note.trim(),
        check_in_date: decision === 'Team can resolve' ? checkIn : null,
      })
      onSaved()
    } catch (error) {
      setError(error.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="agent-insight">
      <h3>{item.task_title || 'Task unavailable'}</h3>
      <p>{item.member_name}, can your team resolve this blocker, or do you need manager support?</p>
      {item.blocker && <p><strong>Blocker:</strong> {item.blocker}</p>}
      {item.response && <p role="status">Saved response: {item.response.decision}</p>}
      <form className="update-form follow-up-form" onSubmit={submitResponse}>
        <label>Decision
          <select value={decision} onChange={(e) => setDecision(e.target.value)} disabled={saving} required>
            <option value="" disabled>Select an option</option>
            <option>Team can resolve</option>
            <option>Manager support needed</option>
          </select>
        </label>
        <label>{decision === 'Manager support needed' ? 'What have you tried, and what support do you need?' : 'What will the team do next?'}
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows="2" maxLength={2000} disabled={saving} required />
        </label>
        {decision === 'Team can resolve' && <label>Check-in date
          <input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} disabled={saving} required />
        </label>}
        <button type="submit" className="primary-button" disabled={saving || !note.trim()}>
          {saving ? 'Saving…' : 'Save response'}
        </button>
        {error && <p role="alert">Could not save response: {error}</p>}
      </form>
    </div>
  )
}


function BlockerTracking({ item, onResolved }) {
  const [tracking, setTracking] = useState(() => ({
    note: item.tracking?.note ?? '',
    target_date: item.tracking?.target_date ?? '',
    status: item.tracking?.status ?? 'Open',
  }))
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  function changeTracking(event) {
    const { name, value } = event.target
    setTracking((current) => ({ ...current, [name]: value }))
    setFeedback('')
    setError('')
  }

  async function saveTracking(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setFeedback('')
    setError('')
    try {
      const saved = await saveBlockerTracking(item.blocker_id, {
        ...tracking,
        update_id: item.update_id,
        target_date: tracking.target_date || null,
      })
      setTracking({ note: saved.note, target_date: saved.target_date || '', status: saved.status })
      setFeedback('Tracking saved.')
      if (saved.status === 'Resolved') onResolved()
    } catch (error) {
      setError(`Could not save tracking: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="update-form follow-up-form" onSubmit={saveTracking} aria-label={`Track ${item.task_title || 'blocker'}`}>
      <label>Follow-up note
        <textarea name="note" value={tracking.note} onChange={changeTracking} rows="2" maxLength={2000} disabled={saving} />
      </label>
      <label>Target date
        <input type="date" name="target_date" value={tracking.target_date} onChange={changeTracking} disabled={saving} />
      </label>
      <label>Tracking status
        <select name="status" value={tracking.status} onChange={changeTracking} disabled={saving}>
          <option>Open</option>
          <option>In Progress</option>
          <option>Resolved</option>
        </select>
      </label>
      <button className="primary-button" type="submit" disabled={saving}>
        {saving ? 'Saving…' : 'Save tracking'}
      </button>
      {feedback && <p role="status">{feedback}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  )
}


function UpdateList({ updates, loading, error, retry }) {
  return (
    <div className="update-list">
      {loading && <p className="empty-state" role="status">Loading updates…</p>}
      {error && (
        <div role="alert">
          <p className="empty-state">Could not load daily updates: {error}</p>
          {retry && <button className="text-button" type="button" onClick={retry}>Reload updates</button>}
        </div>
      )}
      {!loading && !error && updates.length === 0 && <p className="empty-state">No updates yet.</p>}
      {updates.map((update) => {
        const name = update.member_name || 'Team member'
        const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('')
        const status = update.status || 'Not set'
        const statusClass = isBlocked(update) ? 'blocked' : updateStatuses[status] || ''
        const details = [update.department, update.task_title, update.sprint_name, update.update_date].filter(Boolean).join(' · ')
        return (
          <div className="update-row" key={update.id}>
            <div className="avatar small-avatar">{initials}</div>
            <div className="update-info">
              <strong>{name} <span>{details}</span></strong>
              {update.completed_work && <p><strong>Completed:</strong> {update.completed_work}</p>}
              {update.planned_work && <p><strong>Planned:</strong> {update.planned_work}</p>}
              {(update.dependency_title || status === 'Blocked') && <p><strong>Current dependency:</strong> {update.dependency_title || 'No task linked'}{update.dependency_owner && ` · ${update.dependency_owner}`}</p>}
              {update.blockers && <p><strong>{status === 'At Risk' ? 'Risk:' : 'Blockers:'}</strong> {update.blockers}</p>}
            </div>
            <span className={`status-pill ${statusClass}`}>{status}</span>
          </div>
        )
      })}
    </div>
  )
}

export default App

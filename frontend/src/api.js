
const API_URL = 'http://127.0.0.1:8000'

export async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })

  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `API error: ${response.status}`)
  }

  return response.json()
}

export function getUsers() {
  return request('/users')
}

function memberQuery(memberId) {
  return memberId == null ? '' : `?member_id=${memberId}`
}

export function getTasks(memberId) {
  return request('/tasks' + memberQuery(memberId))
}

export function getMessages(userId) {
  return request(`/messages?user_id=${userId}`)
}

export function sendMessage(message) {
  return request('/messages', { method: 'POST', body: JSON.stringify(message) })
}

export function markMessagesRead(recipient, sender, through) {
  return request(`/messages/read?recipient_id=${recipient}&sender_id=${sender}&through_id=${through}`, { method: 'PATCH' })
}

export function getDashboard() {
  return request('/dashboard')
}

export function createTask(task) {
  return request('/tasks', {
    method: 'POST',
    body: JSON.stringify(task),
  })
}

export function updateTaskStatus(id, status) {
  return request(`/tasks/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

export function getDailyUpdates(memberId) {
  return request('/daily-updates' + memberQuery(memberId))
}

export function createDailyUpdate(update) {
  return request('/daily-updates', {
    method: 'POST',
    body: JSON.stringify(update),
  })
}



export function getBlockerAnalysis(memberId) {
  return request('/agent/blocker-analysis' + memberQuery(memberId))
}

export function saveBlockerTracking(id, tracking) {
  return request(`/agent/blocker-tracking/${id}`, {
    method: 'PUT',
    body: JSON.stringify(tracking),
  })
}

export function saveBlockerResponse(id, response) {
  return request(`/agent/blockers/${id}/response`, {
    method: 'PUT',
    body: JSON.stringify(response),
  })
}

export function getProjectDocumentation() {
  return request('/project-documentation')
}

export function createProjectDocumentationNote(note) {
  return request('/project-documentation/notes', {
    method: 'POST',
    body: JSON.stringify(note),
  })
}

export function getDocumentationReport(kind, start, end, sprintId) {
  const query = new URLSearchParams({ kind })
  if (kind === 'sprint' && sprintId) {
    query.set('sprint_id', sprintId)
  } else if (kind === 'sprint') {
    query.set('start', start)
    query.set('end', end)
  }
  return request(`/project-documentation/report?${query}`)
}

export function setTaskDependency(id, dependsOnId) {
  return request(`/tasks/${id}/dependency`, {
    method: 'PUT',
    body: JSON.stringify({ depends_on_id: dependsOnId }),
  })
}

export function saveDependencyReply(id, reply) {
  return request(`/agent/blockers/${id}/dependency-reply`, {
    method: 'PUT',
    body: JSON.stringify(reply),
  })
}

export function getSprints() {
  return request('/sprints')
}

export function createSprint(sprint) {
  return request('/sprints', { method: 'POST', body: JSON.stringify(sprint) })
}

export function assignTaskSprint(id, sprintId) {
  return request(`/tasks/${id}/sprint`, {
    method: 'PUT',
    body: JSON.stringify({ sprint_id: sprintId }),
  })
}

export function getFollowUpNotifications(recipientId) {
  return request(`/follow-up/notifications?recipient_id=${recipientId}`)
}

export function readFollowUpNotification(id, recipientId) {
  return request(`/follow-up/notifications/${id}/read?recipient_id=${recipientId}`, { method: 'PATCH' })
}

export function suggestDependency(blockerId) {
  return request(`/agent/blockers/${blockerId}/suggest-dependency`, { method: 'POST' })
}

export function approveDependencyQuestion(blockerId, proposal) {
  return request(`/agent/blockers/${blockerId}/dependency-question`, {
    method: 'PUT',
    body: JSON.stringify(proposal),
  })
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const accountPattern = /^[-A-Za-z0-9_]{1,40}$/
const fourDigits = value => typeof value === 'string' && /^\d{4}$/.test(value)

export function teamMemberFor(settings, account) {
  const invalid = () => Object.assign(Error('서버의 팀원 JSON 설정을 확인해 주세요.'), {code:'TEAM_CONFIG',status:503})
  let members
  try { members = JSON.parse(settings ?? '{}') } catch { throw invalid() }
  if (!isObject(members)) throw invalid()
  const loginIds = new Set()
  let found = null
  for (const [employeeId, member] of Object.entries(members)) {
    if (!/^\d+$/.test(employeeId) || !isObject(member) || typeof member.name !== 'string' || !member.name.trim()) throw invalid()
    const loginId = member.loginId === undefined ? employeeId : member.loginId
    const card = member.corporateCard
    if (typeof loginId !== 'string' || !accountPattern.test(loginId) || loginIds.has(loginId)) throw invalid()
    if (card !== null && !(isObject(card) && fourDigits(card.first4) && fourDigits(card.last4))) throw invalid()
    loginIds.add(loginId)
    if (loginId === account) found = {employeeId, name:member.name, card:card && {first:card.first4, last:card.last4}}
  }
  return found
}

export function sameCard(a, b) {
  return a?.first === b?.first && a?.last === b?.last
}

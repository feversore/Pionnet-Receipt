export function isAccountField(field) {
  return (!field.type || ['text','email','username'].includes(field.type)) &&
    (field.id==='id' || /아이디|사용자명|계정|이메일|username|user.?id|account|email|login/i.test(field.label+' '+field.id))
}

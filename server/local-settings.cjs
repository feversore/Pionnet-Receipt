const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
require('dotenv').config({path: path.join(root, '.env')})

function readTeamSettings() {
  const file = path.resolve(root, process.env.RECEIPT_TEAM_MEMBERS_FILE || 'config/team-members.json')
  try {
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  } catch (error) {
    if (error.code === 'ENOENT' && !process.env.RECEIPT_TEAM_MEMBERS_FILE) return '{}'
    throw Error('팀원 JSON 파일 경로와 읽기 권한을 확인해 주세요.')
  }
}

module.exports = {readTeamSettings}

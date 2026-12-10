import React from 'react'

const categoryIcons = { lunch: 'lunch', meet: 'meet', 팀장회의비: 'meet', night: 'night' }

export function CategoryIcon({ name }) {
  const icon = categoryIcons[name] || 'won'
  return <span className={'category-icon '+icon} aria-hidden="true"><span className={'icon app-icon icon-'+icon}/></span>
}

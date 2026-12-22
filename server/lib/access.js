// Who can see which leads.
//   admin   - every lead
//   manager - every lead in their team
//   member  - own team's assigned or unassigned leads

export function leadScope(user) {
  if (user.role === 'admin') {
    return {
      where: '1 = 1',
      params: []
    };
  }

  if (user.role === 'manager') {
    return {
      where: 'leads.team = ?',
      params: [user.team]
    };
  }

  if (user.role === 'member') {
    return {
      where: 'leads.team = ? AND (leads.owner_id = ? OR leads.owner_id IS NULL)',
      params: [user.team, user.id]
    };
  }

  // Deny access for unrecognized roles.
  return {
    where: '1 = 0',
    params: []
  };
}
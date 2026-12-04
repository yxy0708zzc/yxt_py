export const ADMIN_PERMISSIONS = Object.freeze([
  'reviewApplications', 'reviewQualifications', 'reviewCases', 'resetPasswords', 'viewResearch', 'viewBackend',
])
export function permissionsOf(user) {
  if (user?.role !== 'admin') return []
  if (user.is_superadmin) return [...ADMIN_PERMISSIONS]
  try {
    return JSON.parse(user.permissions || '[]').filter(value => ADMIN_PERMISSIONS.includes(value))
  } catch { return [] }
}
export function canAdmin(user, permission) {
  return user?.is_enabled !== 0 && user?.role === 'admin' &&
    (Boolean(user.is_superadmin) || permissionsOf(user).includes(permission))
}

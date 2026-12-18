// Dirty Dozen payload verification matrix for CampusConnect Firestore rules
export const DIRTY_DOZEN_CASES = [
  { name: 'Unauthenticated write to /users/attacker', path: 'users/attacker', expected: 'PERMISSION_DENIED' },
  { name: 'Identity spoofing /users/userB by userA', path: 'users/userB', expected: 'PERMISSION_DENIED' },
  { name: 'Self-approval escalation on create', path: 'users/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field role injection', path: 'users/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid document ID poisoning', path: 'users/user$123', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized fullName DoS (>120 chars)', path: 'users/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Client-supplied timestamp forgery', path: 'users/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user PII read leak', path: 'users/userA/private/account', expected: 'PERMISSION_DENIED' },
  { name: 'Verification approval shortcutting by student', path: 'verifications/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Orphaned verification without user profile', path: 'verifications/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Immutable uid/createdAt mutation on update', path: 'users/userA', expected: 'PERMISSION_DENIED' },
  { name: 'Unscoped list query on /verifications', path: 'verifications', expected: 'PERMISSION_DENIED' },
] as const;

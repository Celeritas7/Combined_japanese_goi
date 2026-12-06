// Source route profiles for the consolidated OL-3C review.
// Only LEGACY_GOI_ROUTES is imported by the application entrypoint.
// The prefixed profile is a repository-only proposal exercised by fixtures.
// Neither profile nor a client selection grants database access.
export const LEGACY_GOI_ROUTES = Object.freeze({
  vocabulary: 'vocabulary',
  markings: 'user_markings'
});
export const PROPOSED_PREFIXED_GOI_ROUTES = Object.freeze({
  vocabulary: 'japanese_vocabulary',
  markings: 'japanese_user_markings'
});

export function goiResources(profile) {
  if (profile !== LEGACY_GOI_ROUTES && profile !== PROPOSED_PREFIXED_GOI_ROUTES)
    throw new Error('Unreviewed GOI route profile');
  return Object.freeze({
    [profile.vocabulary]: Object.freeze(['GET']),
    [profile.markings]: Object.freeze(['GET', 'POST'])
  });
}

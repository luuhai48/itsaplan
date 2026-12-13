// The workspace section someone who does not manage the workspace may still open, as the build
// gives it to them; null when there is none, undefined while that is not known. A self-hosted
// instance has none.
export default function useWorkspaceGuestSection(
  _workspaceId: number | null,
): string | null | undefined {
  return null;
}

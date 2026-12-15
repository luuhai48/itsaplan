import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { usePaletteExtras } from '@/cloud';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useDocumentsQuery } from '@/services/documents.service';
import { usePermissions } from '@/hooks/usePermissions';
import { useProjectFeatures } from '@/hooks/useProjectFeatures';
import { useIssueSearchQuery, useOtherProjectIssueSearch } from '@/services/issues.service';
import { issuePath } from '@/utils/paths';
import { ISSUE_PREFIX } from '@/utils/commandFilter';
import { mergeHits } from '@/utils/mergeHits';
import CommandPaletteDocuments from './CommandPaletteDocuments';
import CommandPaletteInitiatives from './CommandPaletteInitiatives';
import CommandPaletteIssues from './CommandPaletteIssues';
import CommandPaletteOtherIssues from './CommandPaletteOtherIssues';

// The server results for what the user types: the open project's issues, its
// documents, the initiatives, then the issues of every other project. An edition adds
// issues and documents found another way (usePaletteExtras) to their groups; when the
// best of them is a clear match and no issue title holds the query, its group comes
// first and its extra hits come before the text matches. Otherwise the documents come
// before the issues when a document title holds the query and no issue title does.
// Nothing below the searching row shows until every search has answered, so the order
// is set once and the selection does not jump. The palette
// mounts it afresh when the input goes from empty to text, so a search never shows
// the hits of the one before. While the user types on, each group keeps its hits
// until the next ones arrive, and until the first issues arrive one row says the
// search is running.
export default function CommandPaletteResults({
  query,
  projectKey,
  projectId,
  allProjects,
  onOpenIssue,
  onClose,
}: {
  query: string;
  projectKey: string | null;
  projectId: number | null;
  allProjects: boolean;
  // Closes the palette, as onClose does, and opens the open project's issue.
  onOpenIssue: (sequenceNumber: number) => void;
  onClose: () => void;
}) {
  const t = useTranslations('palette');
  const router = useRouter();
  // Debounced from the first keystroke, so a burst of keystrokes sends one request,
  // not one for its first character and one for the rest.
  const term = useDebouncedValue(query, 250, '').trim();
  const hasProject = projectId !== null;
  const search = useIssueSearchQuery(projectKey, term, { enabled: hasProject, allProjects });
  const others = useOtherProjectIssueSearch(
    term,
    { key: projectKey, id: projectId },
    { enabled: allProjects },
  );
  const extras = usePaletteExtras(query);
  const { can } = usePermissions();
  const documentsAllowed = useProjectFeatures().documents && can('documents', 'read');
  // The query CommandPaletteDocuments sends too; react-query answers both from one request.
  const documents = useDocumentsQuery(
    projectKey,
    term,
    false,
    term !== '' && documentsAllowed,
    true,
  );
  const documentsAnswered =
    !documentsAllowed ||
    projectKey === null ||
    documents.isError ||
    (documents.data !== undefined && !documents.isPlaceholderData);
  const projectAnswered = search.data !== undefined || search.isError;
  // The first issue search: the open project's, else that of every project.
  const issuesAnswered =
    (hasProject ? projectAnswered : others.answered) && extras.answered && documentsAnswered;
  const needle = term.toLowerCase();
  const exactIssue = [...(search.data ?? []), ...others.hits].some(
    (hit) => hit.identifier.toLowerCase() === needle || hit.title.toLowerCase().includes(needle),
  );
  const extraDocuments = extras.documents.filter((doc) => doc.projectId === projectId);
  // The palette lists the documents of the open project only, so another project's
  // document cannot lead.
  const leads =
    exactIssue || (extras.leads === 'documents' && extraDocuments.length === 0)
      ? null
      : extras.leads;
  const extraFirst = leads === 'issues';
  const titledDocument = (documents.data ?? []).some((doc) =>
    doc.title.toLowerCase().includes(needle),
  );
  const documentsFirst = leads === 'documents' || (titledDocument && !exactIssue && leads === null);
  const hits = issuesAnswered
    ? mergeHits(
        search.data ?? [],
        extras.issues.filter((hit) => hit.projectId === projectId),
        extraFirst,
      )
    : [];
  const otherHits = mergeHits(
    others.hits,
    allProjects ? extras.issues.filter((hit) => hit.projectId !== projectId) : [],
    extraFirst,
  );
  const words = term.split(/\s+/);
  // cmdk keeps its groups in the order they mount, so the leading documents render first.
  const documentGroup = (
    <CommandPaletteDocuments
      projectKey={projectKey}
      query={term}
      enabled={term !== ''}
      shown={issuesAnswered}
      extra={extraDocuments}
      extraFirst={leads === 'documents'}
      onClose={onClose}
    />
  );
  return (
    <>
      {documentsFirst && documentGroup}
      {hasProject && (hits.length > 0 || !issuesAnswered) && (
        <CommandPaletteIssues
          heading={t('issues')}
          hits={hits}
          prefix={ISSUE_PREFIX}
          words={words}
          fetching={!issuesAnswered}
          onOpenIssue={(hit) => onOpenIssue(hit.sequenceNumber)}
        />
      )}
      {!documentsFirst && documentGroup}
      <CommandPaletteInitiatives
        query={term}
        projectId={allProjects ? null : projectId}
        currentProjectId={projectId}
        enabled={term !== '' && (allProjects || hasProject)}
        shown={issuesAnswered}
        onClose={onClose}
      />
      {allProjects && (issuesAnswered || !hasProject) && (
        <CommandPaletteOtherIssues
          hits={issuesAnswered ? otherHits : []}
          words={words}
          fetching={!hasProject && !issuesAnswered}
          onOpenIssue={(hit) => {
            onClose();
            router.push(issuePath(hit.projectRef, hit.sequenceNumber));
          }}
        />
      )}
    </>
  );
}

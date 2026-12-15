ALTER TABLE "knowledge_job" DROP CONSTRAINT "knowledge_job_source_kind_check";--> statement-breakpoint
ALTER TABLE "knowledge_job" ADD CONSTRAINT "knowledge_job_source_kind_check" CHECK ("knowledge_job"."source_kind" IN ('page', 'issue', 'doc'));--> statement-breakpoint
CREATE FUNCTION queue_knowledge_doc() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(NEW.title, NEW.content, NEW.archived_at, NEW.project_id)
    IS NOT DISTINCT FROM ROW(OLD.title, OLD.content, OLD.archived_at, OLD.project_id) THEN
    RETURN NULL;
  END IF;
  -- Both projects: a document moved out of an indexed workspace loses its chunks there.
  IF (TG_OP <> 'DELETE' AND knowledge_on_for_project(NEW.project_id))
    OR (TG_OP <> 'INSERT' AND knowledge_on_for_project(OLD.project_id)) THEN
    PERFORM queue_knowledge_job('doc', ARRAY[COALESCE(NEW.id, OLD.id)]);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER project_document_knowledge_queue
  AFTER INSERT OR UPDATE OR DELETE ON project_document
  FOR EACH ROW EXECUTE FUNCTION queue_knowledge_doc();
--> statement-breakpoint
-- An archived project's issues and documents leave the index, and a project moved to another team
-- may change workspace.
CREATE OR REPLACE FUNCTION queue_knowledge_project() RETURNS trigger AS $$
BEGIN
  IF ROW(NEW.archived_at, NEW.team_id) IS NOT DISTINCT FROM ROW(OLD.archived_at, OLD.team_id) THEN
    RETURN NULL;
  END IF;
  -- The trigger runs after the update, so the old team's workspace is read from OLD.team_id.
  IF NOT knowledge_on_for_project(NEW.id) AND NOT EXISTS (
    SELECT 1 FROM team t JOIN workspace_knowledge wk ON wk.workspace_id = t.workspace_id
    WHERE t.id = OLD.team_id AND wk.enabled) THEN
    RETURN NULL;
  END IF;
  PERFORM queue_knowledge_job('issue', ARRAY(SELECT id FROM issue WHERE project_id = NEW.id));
  PERFORM queue_knowledge_job('doc',
    ARRAY(SELECT id FROM project_document WHERE project_id = NEW.id));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Turned on, the workspace's pages, issues and documents are indexed; turned off, their chunks are
-- removed.
CREATE OR REPLACE FUNCTION queue_knowledge_workspace() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.enabled IS NOT DISTINCT FROM OLD.enabled THEN
    RETURN NULL;
  END IF;
  PERFORM queue_knowledge_job('page',
    ARRAY(SELECT id FROM knowledge_page WHERE workspace_id = NEW.workspace_id));
  PERFORM queue_knowledge_job('issue', ARRAY(
    SELECT i.id FROM issue i
      JOIN project p ON p.id = i.project_id
      JOIN team t ON t.id = p.team_id
    WHERE t.workspace_id = NEW.workspace_id));
  PERFORM queue_knowledge_job('doc', ARRAY(
    SELECT d.id FROM project_document d
      JOIN project p ON p.id = d.project_id
      JOIN team t ON t.id = p.team_id
    WHERE t.workspace_id = NEW.workspace_id));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE "knowledge_job" (
	"source_kind" text NOT NULL,
	"source_id" integer NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_error" text,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_job_source_kind_source_id_pk" PRIMARY KEY("source_kind","source_id"),
	CONSTRAINT "knowledge_job_source_kind_check" CHECK ("knowledge_job"."source_kind" IN ('page', 'issue'))
);
--> statement-breakpoint
CREATE INDEX "knowledge_job_due_idx" ON "knowledge_job" USING btree ("next_attempt_at");--> statement-breakpoint
-- Queues a source for the vector index. A source already waiting gets its turn again, so it has
-- one row however often it changes.
CREATE FUNCTION queue_knowledge_job(kind text, ids integer[]) RETURNS void AS $$
BEGIN
  INSERT INTO knowledge_job (source_kind, source_id)
    SELECT kind, unnest(ids)
  ON CONFLICT (source_kind, source_id) DO UPDATE
    SET attempts = 0, next_attempt_at = now(), last_error = NULL, queued_at = now();
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Issues are indexed only in a workspace whose knowledge base is on, so the queue stays empty
-- where nobody searches.
CREATE FUNCTION knowledge_on_for_project(pid integer) RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1 FROM project p
      JOIN team t ON t.id = p.team_id
      JOIN workspace_knowledge wk ON wk.workspace_id = t.workspace_id
    WHERE p.id = pid AND wk.enabled);
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
CREATE FUNCTION queue_knowledge_page() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(NEW.title, NEW.content, NEW.archived_at)
    IS NOT DISTINCT FROM ROW(OLD.title, OLD.content, OLD.archived_at) THEN
    RETURN NULL;
  END IF;
  PERFORM queue_knowledge_job('page', ARRAY[COALESCE(NEW.id, OLD.id)]);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER knowledge_page_queue
  AFTER INSERT OR UPDATE OR DELETE ON knowledge_page
  FOR EACH ROW EXECUTE FUNCTION queue_knowledge_page();
--> statement-breakpoint
CREATE FUNCTION queue_knowledge_issue() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(NEW.title, NEW.description, NEW.archived_at, NEW.project_id)
    IS NOT DISTINCT FROM ROW(OLD.title, OLD.description, OLD.archived_at, OLD.project_id) THEN
    RETURN NULL;
  END IF;
  -- Both projects: an issue moved out of an indexed workspace loses its chunks there.
  IF (TG_OP <> 'DELETE' AND knowledge_on_for_project(NEW.project_id))
    OR (TG_OP <> 'INSERT' AND knowledge_on_for_project(OLD.project_id)) THEN
    PERFORM queue_knowledge_job('issue', ARRAY[COALESCE(NEW.id, OLD.id)]);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER issue_knowledge_queue
  AFTER INSERT OR UPDATE OR DELETE ON issue
  FOR EACH ROW EXECUTE FUNCTION queue_knowledge_issue();
--> statement-breakpoint
-- An archived project's issues leave the index, and a project moved to another team may change
-- workspace.
CREATE FUNCTION queue_knowledge_project() RETURNS trigger AS $$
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
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER project_knowledge_queue
  AFTER UPDATE ON project
  FOR EACH ROW EXECUTE FUNCTION queue_knowledge_project();
--> statement-breakpoint
-- Turned on, the workspace's pages and issues are indexed; turned off, their chunks are removed.
CREATE FUNCTION queue_knowledge_workspace() RETURNS trigger AS $$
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
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER workspace_knowledge_queue
  AFTER INSERT OR UPDATE ON workspace_knowledge
  FOR EACH ROW EXECUTE FUNCTION queue_knowledge_workspace();

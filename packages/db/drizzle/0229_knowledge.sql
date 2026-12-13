CREATE TABLE "ai_agent_knowledge" (
	"agent_id" integer PRIMARY KEY NOT NULL,
	"access" text NOT NULL,
	CONSTRAINT "ai_agent_knowledge_access_check" CHECK ("ai_agent_knowledge"."access" IN ('read', 'edit'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_editor" (
	"workspace_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_editor_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "knowledge_page" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"parent_id" integer,
	"title" text DEFAULT '' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"content_json" jsonb,
	"icon" text,
	"position" double precision DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_ancestor_id" integer,
	"created_by_user_id" text,
	"updated_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_page_version_check" CHECK ("knowledge_page"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge_page_revision" (
	"id" serial PRIMARY KEY NOT NULL,
	"page_id" integer NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"content_json" jsonb,
	"checkpoint" boolean DEFAULT false NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_page_revision_page_version_unique" UNIQUE("page_id","version")
);
--> statement-breakpoint
CREATE TABLE "workspace_knowledge" (
	"workspace_id" integer PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_agent_knowledge" ADD CONSTRAINT "ai_agent_knowledge_agent_id_ai_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."ai_agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_editor" ADD CONSTRAINT "knowledge_editor_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_editor" ADD CONSTRAINT "knowledge_editor_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page" ADD CONSTRAINT "knowledge_page_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page" ADD CONSTRAINT "knowledge_page_parent_id_knowledge_page_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."knowledge_page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page" ADD CONSTRAINT "knowledge_page_archived_by_ancestor_id_knowledge_page_id_fk" FOREIGN KEY ("archived_by_ancestor_id") REFERENCES "public"."knowledge_page"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page" ADD CONSTRAINT "knowledge_page_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page" ADD CONSTRAINT "knowledge_page_updated_by_user_id_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page_revision" ADD CONSTRAINT "knowledge_page_revision_page_id_knowledge_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."knowledge_page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_page_revision" ADD CONSTRAINT "knowledge_page_revision_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_knowledge" ADD CONSTRAINT "workspace_knowledge_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_page_tree_idx" ON "knowledge_page" USING btree ("workspace_id","parent_id","position","id");--> statement-breakpoint
CREATE INDEX "knowledge_page_parent_idx" ON "knowledge_page" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "knowledge_page_archived_by_idx" ON "knowledge_page" USING btree ("archived_by_ancestor_id");--> statement-breakpoint
-- A snapshot of every change to a page's title or text, as project_document_revision keeps
-- for Docs. An edit by the person who wrote the last revision, within 10 minutes of it, updates
-- that revision, unless it is a restore's. A page keeps its last 20.
CREATE FUNCTION capture_knowledge_page_revision() RETURNS trigger AS $$
DECLARE
  actor_id text := COALESCE(NEW.updated_by_user_id, NEW.created_by_user_id);
  is_checkpoint boolean := current_setting('app.knowledge_checkpoint', true) IS NOT DISTINCT FROM 'true';
  last knowledge_page_revision%ROWTYPE;
BEGIN
  -- A move, archive or restore of the page changes nothing a revision holds.
  IF TG_OP = 'UPDATE' AND ROW(NEW.title, NEW.content, NEW.content_json)
    IS NOT DISTINCT FROM ROW(OLD.title, OLD.content, OLD.content_json) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO last FROM knowledge_page_revision
    WHERE page_id = NEW.id ORDER BY version DESC LIMIT 1;
  IF TG_OP = 'UPDATE'
    AND NOT is_checkpoint
    AND last.id IS NOT NULL
    AND NOT last.checkpoint
    AND last.created_by_user_id IS NOT DISTINCT FROM actor_id
    AND last.created_at >= NEW.updated_at - interval '10 minutes'
  THEN
    UPDATE knowledge_page_revision SET
      version = NEW.version, title = NEW.title, content = NEW.content,
      content_json = NEW.content_json, created_at = NEW.updated_at
      WHERE id = last.id;
  ELSE
    INSERT INTO knowledge_page_revision
      (page_id, version, title, content, content_json, checkpoint, created_by_user_id, created_at)
      VALUES (NEW.id, NEW.version, NEW.title, NEW.content, NEW.content_json, is_checkpoint,
        actor_id, NEW.updated_at)
      ON CONFLICT (page_id, version) DO NOTHING;
  END IF;
  DELETE FROM knowledge_page_revision WHERE id IN (
    SELECT id FROM knowledge_page_revision WHERE page_id = NEW.id
    ORDER BY version DESC OFFSET 20);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER knowledge_page_revision_capture
  AFTER INSERT OR UPDATE ON knowledge_page
  FOR EACH ROW EXECUTE FUNCTION capture_knowledge_page_revision();

CREATE TABLE desk_projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  position REAL
);
CREATE INDEX desk_projects_owner ON desk_projects(owner_id);
ALTER TABLE web_requests ADD COLUMN project_id TEXT;
ALTER TABLE web_requests ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
ALTER TABLE web_requests ADD COLUMN position REAL;
ALTER TABLE web_requests ADD COLUMN is_blank_thread INTEGER NOT NULL DEFAULT 0 CHECK (is_blank_thread IN (0, 1));
ALTER TABLE web_requests ADD COLUMN started_at TEXT;
CREATE INDEX web_requests_owner_thread_created
  ON web_requests(owner_id, COALESCE(thread_id,id), created_at);

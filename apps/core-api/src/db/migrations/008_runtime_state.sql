-- ===========================================================================
-- 24/7 runtime control — desired state + always-on flag per project.
-- The control plane stores the desired state and reconciles it with maleod:
-- when the daemon is offline the state is queued and applied on connect.
-- ===========================================================================

ALTER TABLE hosting_projects ADD COLUMN desired_state TEXT NOT NULL DEFAULT 'stopped';
ALTER TABLE hosting_projects ADD COLUMN always_on INTEGER NOT NULL DEFAULT 0;
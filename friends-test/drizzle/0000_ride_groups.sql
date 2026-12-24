CREATE TABLE ride_groups (
    id TEXT PRIMARY KEY NOT NULL,
    invite TEXT NOT NULL UNIQUE,
    revision INTEGER NOT NULL DEFAULT 1,
    expires_at INTEGER NOT NULL,
    payload TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX ride_groups_expiry ON ride_groups (expires_at);

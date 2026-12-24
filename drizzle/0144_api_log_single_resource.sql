-- v4 M5, decision B179: GET /v1/exceptions/{id}, one exception by its id (the id an exception.created webhook carries).
-- The Developers "Logs" tab (0133) keeps a request's path, never its query string; a path with an id is kept as the
-- route's pattern, "/v1/exceptions/{id}", so an id is never written to the log. Only the check widens; nothing else
-- changes. Read-only: Clearline holds no keys and no endpoint moves funds or changes the books.
ALTER TABLE "api_request_log" DROP CONSTRAINT "api_request_log_path_chk";
--> statement-breakpoint
ALTER TABLE "api_request_log" ADD CONSTRAINT "api_request_log_path_chk" CHECK ("path" ~ '^/v1/[a-z_]{1,40}(/\{id\})?$');

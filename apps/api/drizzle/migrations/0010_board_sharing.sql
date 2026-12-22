CREATE TABLE "board_invites" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"board_id" text NOT NULL,
	"role" text NOT NULL,
	"label" text,
	"created_by" text NOT NULL,
	"editor_limit" integer,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "board_members" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "board_members" ADD COLUMN "added_by" text;--> statement-breakpoint
ALTER TABLE "board_invites" ADD CONSTRAINT "board_invites_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "board_invites_token_idx" ON "board_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "board_invites_board_idx" ON "board_invites" USING btree ("board_id");
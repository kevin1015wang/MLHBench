-- Adds the "Judge with Entire" toggle to prize categories. Categories with it
-- on are skipped by the per-project LLM prize agent and are instead judged in
-- one batch per event by the Entire judge CLI (see src/lib/entire/).
--
-- Apply once against the existing database, after
-- 20261020010000_user_hidden_prize_slugs.sql.

begin;

alter table prize_categories
  add column entire_judging boolean not null default false;

commit;

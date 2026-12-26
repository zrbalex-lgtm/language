# SQL

`01_schema.sql` — the tables, as they are in Supabase (project *Home projects*, schema `language`).

The `lang2_*` RPC functions are **not** kept here as files: they live in Supabase and are
versioned there as migrations. To pull the current definitions down:

```bash
supabase db dump --schema public --data-only=false \
  --db-url "postgresql://postgres:PASSWORD@db.opufwbpkuofxhfmlqhqq.supabase.co:5432/postgres" \
  > dump.sql
```

or, inside the SQL editor:

```sql
select p.proname, pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'lang2_%'
order by 1;
```

## Migrations applied (in order)

| name | what it does |
|---|---|
| `language_v2_core_schema` | learners, courses, chapters, card_sets, cards, progress, reviews, daily plan |
| `language_v2_extra_card_columns` | `cards.plural`, `cards.part_of_speech` |
| `language_v2_migrate_legacy_german` | copies `language.words` / `language.progress` into the new model |
| `lang2_helpers_and_catalog` | `srs_interval`, `srs_cap`, learner and tree functions |
| `lang2_deck` | one session's worth of cards |
| `lang2_answer` | records an answer and reschedules the card |
| `lang2_import_and_editing` | bulk import, card/set editing |
| `lang2_goals_and_plan` | daily goal, daily plan |
| `lang2_daily_test_and_submit` | the final test of the day and its grading |
| `lang2_mistakes_and_dashboard` | problem words, statistics |
| `lang2_settings_and_ai` | optional Gemini key, cached examples |

## The old tables are untouched

`language.words` (1731 rows) and `language.progress` (424 rows) are still there and still
feed `classic.html` through the original `lang_*` functions. The new model holds a copy of
that data, so progress made in the new app does not flow back into the old page.
| `lang2_active_course` | `learners.course_id`, `scope_sets()`, course list and switch |
| `lang2_scope_by_course` | plan, test, dashboard, deck and mistakes scoped to the active course |

/*
  Vocabulary Learning & Mastery System — core schema.

  Lives in schema `language`, next to the original `language.words` /
  `language.progress` tables, which are left untouched so the classic
  flash-card page keeps working.

  Hierarchy: course (language pair) -> chapter -> card_set -> card.
  Progress is tracked per learner, per card, and separately per mastery
  level (1 recognition, 2 recall, 3 written, 4 context).
*/

create schema if not exists language;

-- ---------------------------------------------------------------- learners
create table if not exists language.learners (
  id          bigint generated always as identity primary key,
  name        text not null,
  slug        text not null unique,                    -- lower(trim(name)), also the key of the legacy progress table
  pin         text,                                    -- optional, 4-6 digits; not a security boundary, just to stop siblings poking around
  is_admin    boolean not null default false,          -- may edit dictionaries and other learners' goals
  avatar      text,                                    -- single emoji shown on the picker
  created_at  timestamptz not null default now()
);

-- ----------------------------------------------------------------- courses
create table if not exists language.courses (
  id           bigint generated always as identity primary key,
  title        text not null,                          -- "Français", "Deutsch"
  source_lang  text not null,                          -- BCP-47-ish code of the language the learner already knows
  target_lang  text not null,                          -- code of the language being learned
  source_label text,                                   -- human label, e.g. "Deutsch"
  target_label text,
  position     int not null default 0,
  created_at   timestamptz not null default now(),
  unique (title, source_lang, target_lang)
);

create table if not exists language.chapters (
  id         bigint generated always as identity primary key,
  course_id  bigint not null references language.courses(id) on delete cascade,
  title      text not null,                            -- "Leçon 3"
  position   int not null default 0,
  created_at timestamptz not null default now(),
  unique (course_id, title)
);

create table if not exists language.card_sets (
  id         bigint generated always as identity primary key,
  chapter_id bigint not null references language.chapters(id) on delete cascade,
  title      text not null,                            -- "Ma chambre"
  category   text,                                     -- free-form topic tag
  position   int not null default 0,
  created_at timestamptz not null default now(),
  unique (chapter_id, title)
);

-- ------------------------------------------------------------------- cards
create table if not exists language.cards (
  id                  bigint generated always as identity primary key,
  set_id              bigint not null references language.card_sets(id) on delete cascade,
  term                text not null,                   -- the thing being learned (target language), without the article
  translation         text not null,                   -- its meaning in the language the learner knows
  article             text,                            -- le / la / les / un / une / der / die / das ...
  plural              text,
  part_of_speech      text,
  transcription       text,
  example             text,                            -- example sentence in the target language
  example_translation text,
  alt_answers         text[] not null default '{}',    -- other spellings accepted as correct
  alt_translations    text[] not null default '{}',    -- other accepted answers in the reverse direction
  tags                text[] not null default '{}',
  audio_url           text,
  notes               text,
  freq_rank           int,                             -- lower = more frequent; used to order new cards
  position            int not null default 0,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now()
);

create index if not exists cards_set_idx on language.cards(set_id) where is_active;
create index if not exists cards_term_idx on language.cards(set_id, lower(term));

-- ---------------------------------------------------------------- progress
/*
  status:
    new           never answered
    learning      answered, not yet written correctly
    learned       written correctly at least once
    consolidating going through spaced repetition
    mastered      written correctly on >= 2 distinct days, the last of them
                  at least 7 days after the card was first learned
    needs_review  due date has passed
    problematic   repeated mistakes
  step: index into the interval ladder (see language.srs_interval)
*/
create table if not exists language.card_progress (
  learner_id       bigint not null references language.learners(id) on delete cascade,
  card_id          bigint not null references language.cards(id) on delete cascade,
  status           text not null default 'new',
  step             smallint not null default 0,
  reps             int not null default 0,
  lapses           int not null default 0,
  correct_cnt      int not null default 0,
  wrong_cnt        int not null default 0,
  written_ok_days  date[] not null default '{}',       -- distinct days with an objective correct written answer
  first_learned_at timestamptz,
  last_review_at   timestamptz,
  due_at           timestamptz not null default now(),
  primary key (learner_id, card_id)
);

create index if not exists card_progress_due_idx on language.card_progress(learner_id, due_at);

create table if not exists language.level_progress (
  learner_id  bigint not null references language.learners(id) on delete cascade,
  card_id     bigint not null references language.cards(id) on delete cascade,
  level       smallint not null check (level between 1 and 4),
  reps        int not null default 0,
  correct_cnt int not null default 0,
  wrong_cnt   int not null default 0,
  streak      int not null default 0,
  last_result text,
  last_at     timestamptz,
  primary key (learner_id, card_id, level)
);

/*
  Every answer ever given. `objective` is false for self-graded answers
  (spoken / "I knew it" on a flash card), so they can be excluded from
  the figures that decide whether the daily goal was met.
*/
create table if not exists language.reviews (
  id         bigint generated always as identity primary key,
  learner_id bigint not null references language.learners(id) on delete cascade,
  card_id    bigint not null references language.cards(id) on delete cascade,
  level      smallint not null,
  mode       text not null,                            -- flashcards | learn | write | test | mistakes | daily | context
  result     text not null,                            -- correct | minor | wrong | skip
  objective  boolean not null default true,
  error_type text,                                     -- unknown | article | gender | spelling | accent | preposition | conjugation | usage
  answer     text,
  expected   text,
  session_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists reviews_learner_idx on language.reviews(learner_id, created_at desc);
create index if not exists reviews_card_idx on language.reviews(learner_id, card_id);

-- ------------------------------------------------------------ daily plan
create table if not exists language.daily_goals (
  learner_id          bigint primary key references language.learners(id) on delete cascade,
  new_per_day         int not null default 25,
  min_reviews         int not null default 25,
  target_accuracy     int not null default 90,         -- % of correct written answers
  max_minutes         int not null default 30,
  require_context     boolean not null default true,
  context_count       int not null default 5,
  context_min_correct int not null default 4,
  exam_date           date,
  updated_at          timestamptz not null default now()
);

-- which sets the learner is working towards (empty = everything)
create table if not exists language.goal_sets (
  learner_id bigint not null references language.learners(id) on delete cascade,
  set_id     bigint not null references language.card_sets(id) on delete cascade,
  primary key (learner_id, set_id)
);

/*
  One row per learner per day.
  attempts: [{ n, at, written_pct, new_pct, context_pct, status, cards, correct }]
  The first attempt is kept separately so that re-taking the test after
  working on the mistakes never overwrites the original result.
*/
create table if not exists language.daily_log (
  learner_id   bigint not null references language.learners(id) on delete cascade,
  day          date not null,
  new_done     int not null default 0,
  reviews_done int not null default 0,
  seconds      int not null default 0,
  status       text not null default 'not_completed',  -- completed | partial | not_completed | time_limit
  first_result jsonb,
  attempts     jsonb not null default '[]'::jsonb,
  updated_at   timestamptz not null default now(),
  primary key (learner_id, day)
);

/* Optional Gemini helper for context exercises and generated examples.
   The key is only handed to the page against the family code. */
create table if not exists language.settings (
  id         int primary key default 1 check (id = 1),
  ai_key     text,
  ai_model   text not null default 'gemini-2.0-flash',
  home_code  text,
  updated_at timestamptz not null default now()
);
alter table language.settings enable row level security;
insert into language.settings (id) values (1) on conflict do nothing;

-- RLS on: nothing is reachable with the publishable key except through the
-- lang2_* SECURITY DEFINER functions.
alter table language.learners      enable row level security;
alter table language.courses       enable row level security;
alter table language.chapters      enable row level security;
alter table language.card_sets     enable row level security;
alter table language.cards         enable row level security;
alter table language.card_progress enable row level security;
alter table language.level_progress enable row level security;
alter table language.reviews       enable row level security;
alter table language.daily_goals   enable row level security;
alter table language.goal_sets     enable row level security;
alter table language.daily_log     enable row level security;

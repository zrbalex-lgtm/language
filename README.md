# Deutsch · Karten

Простой сайт с флеш-карточками для немецких слов. Хостинг — GitHub Pages, данные — Supabase (проект *Home projects*, схема `language`).

## Данные

- `language.words` — слова (одна строка = одна карточка): `de`, `article` (der/die/das), `plural`, `ru`, `part_of_speech`, `example_de`, `example_ru`, `topic`, `level`, `is_active`.
- `language.progress` — прогресс по ученику (коробки Лейтнера 0–5, `due_at`).

Сайт ходит в базу только через RPC-функции: `lang_cards`, `lang_review`, `lang_topics`. Напрямую к таблицам публичный ключ доступа не имеет.

Слова добавляются в Supabase Table Editor или SQL:

```sql
insert into language.words (de, article, plural, ru, topic, level)
values ('Baum', 'der', 'die Bäume', 'дерево', 'Natur', 'A1');
```

## Интервалы повторения

Верно → следующая коробка, ошибка → коробка 0. Следующий показ: 0 → сразу, 1 → 1 день, 2 → 2, 3 → 4, 4 → 8, 5 → 16 дней.

## Управление

Тап по карточке — перевернуть; ✓ / ✗ — ответ (с клавиатуры: пробел, → и ←, `S` — озвучить).

## Словарь

Около 1100 самых употребимых слов и фраз (уровни A1–B1, 29 тем) с артиклем, множественным числом и русским переводом. Используется швейцарское написание (`ss` вместо `ß`).
`freq_rank` — ранг словоформы в частотном списке [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (OpenSubtitles 2018, CC BY-SA 4.0); чем меньше, тем частотнее. Новые слова в сессию берутся по этому рангу (по умолчанию +20 за сессию).

Массовая загрузка — служебная функция `language.load_words(text)`; на вход строки вида `de|article|plural|ru|pos|topic|level|freq_rank`.

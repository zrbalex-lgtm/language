# Build lang2_import() calls for Leçon 1, transcribed from the textbook pages.
# Columns: french, ipa, german  (notes in a 4th field when present)
import json, re

SETS = [
("Entrée", [
 ("une entrée", "ynɑ̃tʀe", "ein Eingang"),
 ("et", "e", "und"),
 ("Salut !", "saly", "Hallo!; Tschüss!", "fam."),
 ("Ça va ?", "sava", "Wie geht's?"),
 ("bien", "bjɛ̃", "gut", "adv."),
 ("merci", "mɛʀsi", "danke"),
 ("Et toi ?", "etwa", "Und du?"),
 ("super", "sypɛʀ", "super; toll", "inv."),
 ("A plus !", "aplys", "Bis später!", "fam."),
 ("Bonjour !", "bɔ̃ʒuʀ", "Guten Tag!"),
 ("je m'appelle", "ʒəmapɛl", "ich heiße"),
 ("moi", "mwa", "ich (betont)"),
 ("Moi, c'est…", "mwasɛ", "Ich bin …"),
 ("Au revoir !", "ɔʀvwaʀ", "Auf Wiedersehen!"),
 ("oui", "wi", "ja"),
 ("une bise", "ynbiz", "ein Wangenkuss zur Begrüßung"),
]),
("Atelier A · Les mots", [
 ("Bienvenue !", "bjɛ̃v(ə)ny", "Willkommen!"),
 ("en", "ɑ̃", "in"),
 ("une adresse", "ynadʀɛs", "eine Adresse"),
 ("un film", "ɛ̃film", "ein Film"),
 ("une banane", "ynbanan", "eine Banane"),
 ("une orange", "ynɔʀɑ̃ʒ", "eine Orange"),
 ("un croissant", "ɛ̃kʀwasɑ̃", "ein Croissant"),
 ("une guitare", "yngitaʀ", "eine Gitarre"),
 ("un parc", "ɛ̃paʀk", "ein Park"),
 ("une salade", "ynsalad", "ein Salat"),
 ("un bonbon", "ɛ̃bɔ̃bɔ̃", "ein Bonbon"),
 ("une famille", "ynfamij", "eine Familie"),
 ("une tomate", "yntɔmat", "eine Tomate"),
 ("un groupe", "ɛ̃gʀup", "eine Gruppe; eine Band"),
 ("un bus", "ɛ̃bys", "ein Bus"),
 ("un café", "ɛ̃kafe", "ein Kaffee; ein Café"),
 ("un pull", "ɛ̃pyl", "ein Pulli", "fam."),
 ("un numéro", "ɛ̃nymeʀo", "eine Nummer"),
 ("Qu'est-ce que c'est ?", "kɛskəsɛ", "Was ist das?"),
 ("c'est…", "sɛ", "das ist …"),
]),
("Atelier A · Le cours de guitare", [
 ("un sac", "ɛ̃sak", "eine Tasche"),
 ("de/d'", "də", "von"),
 ("être", "ɛtʀ", "sein", "je suis, tu es, il/elle/on est"),
 ("là", "la", "da; hier"),
 ("Pardon.", "paʀdɔ̃", "Entschuldigung."),
 ("monsieur…", "məsjø", "Herr …"),
 ("pour", "puʀ", "für"),
 ("un cours", "ɛ̃kuʀ", "ein Kurs; eine Unterrichtsstunde"),
 ("un cours de guitare", "ɛ̃kuʀdəgitaʀ", "ein Gitarrenkurs"),
 ("alors", "alɔʀ", "also"),
 ("le mercredi", "ləmɛʀkʀədi", "mittwochs", "mercredi ohne Artikel: am Mittwoch"),
 ("il y a", "ilja", "es gibt"),
 ("avec", "avɛk", "mit"),
 ("le samedi", "samdi", "samstags"),
]),
("Atelier A · Faire connaissance", [
 ("cool", "kul", "cool", "fam."),
 ("aussi", "osi", "auch"),
 ("d'accord !", "dakɔʀ", "einverstanden; o.k."),
 ("euh…", "ø", "äh …"),
 ("encore", "ɑ̃kɔʀ", "noch"),
 ("une place", "ynplas", "ein Platz"),
 ("Comment ?", "kɔmɑ̃", "Wie? (Fragewort)"),
 ("Tu t'appelles comment ?", "tytapɛlkɔmɑ̃", "Wie heißt du?"),
 ("C'est bon.", "sɛbɔ̃", "Das ist o.k."),
 ("dix", "dis", "zehn"),
 ("une minute", "ynminyt", "eine Minute"),
 ("plus tard", "plytaʀ", "später"),
 ("une maison", "ynmɛzɔ̃", "ein Haus"),
 ("à la maison", "alamɛzɔ̃", "zu Hause; nach Hause"),
 ("avoir", "avwaʀ", "haben", "j'ai, tu as, il a, elle a, on a"),
 ("un problème", "ɛ̃pʀɔblɛm", "ein Problem"),
 ("Tiens !", "tjɛ̃", "Schau mal!; Na, sowas!"),
 ("dans", "dɑ̃", "in"),
 ("un porte-monnaie", "ɛ̃pɔʀtmɔnɛ", "ein Geldbeutel", "pl. des porte-monnaies"),
 ("un nom", "ɛ̃nɔ̃", "ein Name"),
 ("l'âge", "laʒ", "das Alter", "m."),
 ("Tu as quel âge ?", "tyakɛlaʒ", "Wie alt bist du?"),
 ("un an", "ɛ̃nɑ̃", "ein Jahr"),
 ("J'ai 14 ans.", "ʒekatɔʀzɑ̃", "Ich bin 14 Jahre alt."),
 ("un anniversaire", "ɛ̃nanivɛʀsɛʀ", "ein Geburtstag"),
 ("septembre", "sɛptɑ̃bʀ", "September", "m."),
 ("le 19 septembre", "lədiznœfsɛptɑ̃bʀ", "am 19. September"),
 ("mais", "mɛ", "aber"),
 ("bientôt", "bjɛ̃to", "bald"),
 ("où", "u", "wo"),
 ("Tu habites où ?", "tyabitu", "Wo wohnst du?"),
 ("J'habite…", "ʒabit", "Ich wohne …"),
]),
("Atelier A · L'adresse", [
 ("une rue", "ynʀy", "eine Straße"),
 ("une boulangerie", "ynbulɑ̃ʒʀi", "eine Bäckerei"),
 ("un portable", "ɛ̃pɔʀtabl", "ein Handy; ein Mobiltelefon"),
 ("un numéro de portable", "ɛ̃nymeʀodəpɔʀtabl", "eine Handynummer"),
 ("une idée", "ynide", "eine Idee"),
 ("madame…", "madam", "Frau …"),
 ("mademoiselle…", "madmwazɛl", "Anrede für eine junge Frau"),
 ("non", "nɔ̃", "nein"),
 ("une question", "ynkɛstjɔ̃", "eine Frage"),
 ("de… à", "də… a", "von … bis"),
 ("à", "a", "in"),
]),
("Atelier B · Une histoire", [
 ("une histoire", "ynistwaʀ", "eine Geschichte"),
 ("Quelle histoire !", "kɛlistwaʀ", "Was für eine Geschichte!"),
 ("mon/ma/mes", "mɔ̃/ma/me", "mein/meine"),
 ("Allô ?", "alo", "Hallo? (am Telefon)"),
 ("ton/ta/tes", "tɔ̃/ta/te", "dein/deine"),
 ("les affaires", "lezafɛʀ", "die Sachen", "f., pl."),
 ("un rendez-vous", "ɛ̃ʀɑ̃devu", "eine Verabredung; ein Treffen"),
 ("un père", "ɛ̃pɛʀ", "ein Vater"),
 ("Quoi ?", "kwa", "Was?"),
 ("qui ?", "ki", "wer?"),
 ("C'est qui ?", "sɛki", "Wer ist das?"),
]),
("Atelier B · La famille", [
 ("avoir rendez-vous avec qn", "avwaʀʀɑ̃devu", "eine Verabredung mit jdm. haben; sich mit jdm. treffen"),
 ("ce sont", "səsɔ̃", "das sind"),
 ("son/sa/ses", "sɔ̃/sa/se", "sein/seine"),
 ("pourquoi", "puʀkwa", "warum"),
 ("parfois", "paʀfwa", "manchmal"),
 ("être dans la lune", "ɛtʀdɑ̃lalyn", "zerstreut sein"),
 ("non ?", "nɔ̃", "…, nicht wahr?; … oder?"),
 ("un fils", "ɛ̃fis", "ein Sohn"),
 ("toujours", "tuʒuʀ", "immer"),
 ("un copain/une copine", "ɛ̃kɔpɛ̃/ynkɔpin", "ein Freund/eine Freundin", "fam."),
 ("voilà", "vwala", "da ist; da sind"),
 ("attends…", "atɑ̃", "warte …"),
 ("un chien", "ɛ̃ʃjɛ̃", "ein Hund"),
 ("il s'appelle", "ilsapɛl", "er heißt"),
]),
("Atelier B · La musique", [
 ("le hip-hop", "ləipɔp", "der Hip-Hop", "h aspiré: le hip-hop"),
 ("une guitare électrique", "yngitaʀelɛktʀik", "eine E-Gitarre"),
 ("le rock", "ləʀɔk", "die Rockmusik"),
 ("la musique", "lamyzik", "die Musik"),
 ("ensemble", "ɑ̃sɑ̃bl", "gemeinsam; zusammen"),
 ("sympa", "sɛ̃pa", "nett", "fam."),
 ("une surprise", "ynsyʀpʀiz", "eine Überraschung"),
 ("ça", "sa", "das", "Kurzform von «cela»"),
 ("une tarte", "yntaʀt", "ein Kuchen"),
 ("le chocolat", "ləʃɔkɔla", "die Schokolade"),
 ("une tarte au chocolat", "yntaʀtoʃɔkɔla", "ein Schokoladenkuchen"),
]),
("Atelier B · Encore des mots", [
 ("une spécialité", "ynspesjalite", "eine Spezialität; eine Besonderheit"),
 ("un prof/une prof", "ɛ̃pʀɔf/ynpʀɔf", "ein Lehrer/eine Lehrerin", "fam.; formal: un professeur/une professeure"),
 ("une fille", "ynfij", "ein Mädchen"),
 ("un téléphone", "ɛ̃telefɔn", "ein Telefon"),
]),
("Les mois de l'année", [
 ("janvier", "ʒɑ̃vje", "Januar"),
 ("février", "fevʀije", "Februar"),
 ("mars", "maʀs", "März"),
 ("avril", "avʀil", "April"),
 ("mai", "mɛ", "Mai"),
 ("juin", "ʒɥɛ̃", "Juni"),
 ("juillet", "ʒɥijɛ", "Juli"),
 ("août", "ut", "August"),
 ("septembre", "sɛptɑ̃bʀ", "September"),
 ("octobre", "ɔktɔbʀ", "Oktober"),
 ("novembre", "nɔvɑ̃bʀ", "November"),
 ("décembre", "desɑ̃bʀ", "Dezember"),
]),
("On compte (0–31)", [
 ("zéro", "zeʀo", "null", "0"), ("un", "ɛ̃", "eins", "1"),
 ("deux", "dø", "zwei", "2"), ("trois", "tʀwa", "drei", "3"),
 ("quatre", "katʀ", "vier", "4"), ("cinq", "sɛ̃k", "fünf", "5"),
 ("six", "sis", "sechs", "6"), ("sept", "sɛt", "sieben", "7"),
 ("huit", "ɥit", "acht", "8"), ("neuf", "nœf", "neun", "9"),
 ("dix", "dis", "zehn", "10"), ("onze", "ɔ̃z", "elf", "11"),
 ("douze", "duz", "zwölf", "12"), ("treize", "tʀɛz", "dreizehn", "13"),
 ("quatorze", "katɔʀz", "vierzehn", "14"), ("quinze", "kɛ̃z", "fünfzehn", "15"),
 ("seize", "sɛz", "sechzehn", "16"), ("dix-sept", "diset", "siebzehn", "17"),
 ("dix-huit", "dizɥit", "achtzehn", "18"), ("dix-neuf", "diznœf", "neunzehn", "19"),
 ("vingt", "vɛ̃", "zwanzig", "20"), ("vingt-et-un", "vɛ̃teɛ̃", "einundzwanzig", "21"),
 ("vingt-deux", "vɛ̃tdø", "zweiundzwanzig", "22"), ("vingt-trois", "vɛ̃ttʀwa", "dreiundzwanzig", "23"),
 ("vingt-quatre", "vɛ̃tkatʀ", "vierundzwanzig", "24"), ("vingt-cinq", "vɛ̃tsɛ̃k", "fünfundzwanzig", "25"),
 ("vingt-six", "vɛ̃tsis", "sechsundzwanzig", "26"), ("vingt-sept", "vɛ̃tsɛt", "siebenundzwanzig", "27"),
 ("vingt-huit", "vɛ̃tɥit", "achtundzwanzig", "28"), ("vingt-neuf", "vɛ̃tnœf", "neunundzwanzig", "29"),
 ("trente", "tʀɑ̃t", "dreißig", "30"), ("trente-et-un", "tʀɑ̃teɛ̃", "einunddreißig", "31"),
]),
("Mon dico · A l'école", [
 ("un stylo", "ɛ̃stilo", "ein Kugelschreiber"),
 ("un cahier", "ɛ̃kaje", "ein Heft"),
 ("une règle", "ynʀɛgl", "ein Lineal"),
 ("un crayon", "ɛ̃kʀɛjɔ̃", "ein Bleistift"),
 ("une gomme", "yngɔm", "ein Radiergummi"),
 ("une trousse", "yntʀus", "ein Mäppchen"),
 ("un effaceur", "ɛ̃nefasœʀ", "ein Tintenkiller"),
 ("un livre", "ɛ̃livʀ", "ein Buch"),
 ("un lecteur MP3", "ɛ̃lɛktœʀɛmpetʀwa", "ein MP3-Player"),
 ("une clé", "ynkle", "ein Schlüssel"),
 ("une calculatrice", "ynkalkylatʀis", "ein Taschenrechner"),
]),
("Mon dico · Mes animaux", [
 ("un hamster", "ɛ̃amstɛʀ", "ein Hamster"),
 ("une perruche", "ynpeʀyʃ", "ein Wellensittich"),
 ("un serpent", "ɛ̃sɛʀpɑ̃", "eine Schlange"),
 ("un chat", "ɛ̃ʃa", "eine Katze"),
 ("un cochon d'Inde", "ɛ̃kɔʃɔ̃dɛ̃d", "ein Meerschweinchen"),
 ("un lapin", "ɛ̃lapɛ̃", "ein Kaninchen"),
 ("un poisson", "ɛ̃pwasɔ̃", "ein Fisch"),
]),
("Mon dico · Ma musique", [
 ("le rap", "ləʀap", "der Rap"),
 ("le R&B", "ləaʀɛnbi", "der R&B"),
 ("le punk", "ləpœnk", "der Punk"),
 ("la techno", "latɛkno", "die Technomusik"),
 ("le pop", "ləpɔp", "der Pop"),
 ("le heavy metal", "ləɛvimetal", "der Heavy Metal"),
 ("le jazz", "lədʒaz", "der Jazz"),
]),
]

FR_ARTICLES = {"le", "la", "les", "un", "une", "des"}

def split_article(term):
    """Same rule as the importer: only a short, lowercase noun phrase."""
    if any(ch in term for ch in "?!.…") or "/" in term or " : " in term:
        return None, term
    parts = term.split(" ")
    if len(parts) < 2 or parts[0].lower() not in FR_ARTICLES:
        return None, term
    if parts[0][0].isupper() or len(parts) - 1 > 3:
        return None, term
    return parts[0], " ".join(parts[1:])

calls, total, warn = [], 0, []
for title, rows in SETS:
    cards, seen = [], set()
    for row in rows:
        fr, ipa, de = row[0], row[1], row[2]
        note = row[3] if len(row) > 3 else None
        article, term = split_article(fr)
        if article and term.lower() in seen:
            article, term = None, fr
        if term.lower() in seen:
            warn.append(f"{title}: duplicate {term}")
            continue
        seen.add(term.lower())
        c = {"term": term, "translation": de, "transcription": ipa}
        if article:
            c["article"] = article
        if note:
            c["notes"] = note
        cards.append(c)
    total += len(cards)
    payload = {
        "course": {"title": "Français", "source_lang": "de", "target_lang": "fr",
                   "source_label": "Deutsch", "target_label": "Français"},
        "chapter": {"title": "Leçon 1"},
        "set": {"title": title, "category": title},
        "cards": cards,
    }
    js = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("'", "''")
    calls.append(f"select public.lang2_import('{js}'::jsonb);")
    print(f"{title:36s} {len(cards):3d}")

open("/home/claude/test/lecon1.sql", "w", encoding="utf-8").write("\n".join(calls))
print("\ntotal", total, "| warnings:", warn or "none")
print("bytes", len("\n".join(calls)))

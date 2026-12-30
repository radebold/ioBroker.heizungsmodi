# ioBroker.heizungsmodi

Kalenderbasierte Steuerung der Heizungs-Betriebsart für ioBroker.

Der Adapter wertet Google-Kalender/iCal-Einträge oder ioBroker-Kalender-States aus und schreibt die konfigurierte Betriebsart in einen Ziel-State, zum Beispiel den Betriebsart-State einer Heizung oder Wärmepumpe.

## Funktionen

- Adapter-Struktur in TypeScript
- JSON-Config Admin UI für ioBroker Admin 6+
- Kalenderquellen-Tabelle mit:
  - ioBroker-State, z. B. aus einem vorhandenen iCal-/Google-Kalender-Adapter
  - private Google-Kalender-iCal-URL
- State-Auswahl/Suchfeld über JSON-Config `objectId`
- Regel-Tabelle mit konfigurierbaren Vergleichen:
  - enthält
  - ist gleich
  - beginnt mit
  - endet mit
  - regulärer Ausdruck
- Prioritätsbasierte Regel-Auswertung
- Automatisches Mapping von Enum-Werten: Wenn der Ziel-State `common.states` definiert, kann eine Bezeichnung wie `AUTOMATIK` automatisch auf den passenden Schlüssel gemappt werden
- Dry-Run ist standardmäßig aktiv
- Manuelle Prüfung über `heizungsmodi.0.control.forceEvaluation`

## Typische Einrichtung

1. Adapter installieren.
2. **Dry-Run** aktiviert lassen.
3. Ziel-State für die Heizungs-Betriebsart konfigurieren.
4. Kalenderquelle anlegen:
   - `Quelle = ioBroker-State`: State über das Such-/Auswahlfeld übernehmen.
   - `Quelle = Google/iCal-URL`: private iCal-URL aus Google Kalender einfügen.
5. Regeln anlegen, zum Beispiel:

| Kalender-ID | Feld | Vergleich | Suchtext | Betriebsart/Wert | Priorität |
|---|---|---|---|---|---:|
| home | Titel | enthält | Urlaub | ABSENKBETRIEB | 200 |
| home | Titel | enthält | Homeoffice | TAGBETRIEB | 100 |
| home | Alle | enthält | Warmwasser | WARMWASSER | 100 |

6. Ergebnis unter `heizungsmodi.0.result.*` prüfen.
7. **Dry-Run** erst deaktivieren, wenn Ergebnis und Ziel-State korrekt sind.

## Werte für die Betriebsart

Der Adapter schreibt den in der Regel konfigurierten Wert in den Ziel-State. Wenn der Ziel-State numerisch ist und Enum-Werte definiert, können Bezeichnungen direkt verwendet werden. Beispiel:

```json
"states": {
  "0": "AUTOMATIK",
  "1": "BEREITSCHAFT",
  "2": "TAGBETRIEB"
}
```

Wenn in der Regel `TAGBETRIEB` steht, schreibt der Adapter `2` in den numerischen Ziel-State.

## Verhalten der Kalenderquellen

### ioBroker-State

Der Adapter kann Text, JSON-Objekte oder JSON-Arrays aus einem konfigurierten State lesen. Bei JSON-Einträgen werden typische Felder wie `title`, `summary`, `description`, `location`, `start` und `end` geprüft. Wenn kein Start/Ende gefunden wird, gilt der Eintrag als aktuell relevant.

### Google/iCal-URL

Der Adapter lädt den iCal-Feed und wertet aktive Termine aus. Serientermine werden erweitert, sofern `node-ical` ein RRULE-Objekt bereitstellt.

## Sicherheitshinweis

Heizungsmodien können echte Auswirkungen haben. Dry-Run aktiv lassen, bis Regeln und Ziel-State-Mapping geprüft sind. Am besten in einen Befehls-/Command-State schreiben, nicht in einen reinen Status-State.

## Entwicklung

```bash
npm install
npm run build
npm test
```

Sinnvolle Prüfungen vor Veröffentlichung:

```bash
npm run lint
npm run test:package
npm pack --dry-run
```

Für die Aufnahme ins Repository nach dem Push den offiziellen Adapter-Checker ausführen.

## Changelog

### 0.5.0

- Initiale TypeScript-Version
- JSON-Config Admin UI
- Kalenderquellen- und Regel-Tabellen
- Dry-Run und Laufzeit-Ergebnis-States

## Lizenz

MIT

## Installation aus GitHub bei Code 25

Falls `iobroker url ...` nach erfolgreichem npm-Build mit `Cannot install ...: 0` abbricht, den Adapter-Namen explizit angeben oder manuell installieren:

```bash
cd /opt/iobroker
iobroker url https://github.com/radebold/ioBroker.heizungsmodi.git heizungsmodi --host iob --debug
```

Alternative:

```bash
cd /opt/iobroker
npm install github:radebold/ioBroker.heizungsmodi#main
iobroker upload heizungsmodi
iobroker add heizungsmodi --host iob
```


### Stiebel ISG operating modes

This custom build contains predefined operating modes for the target state `stiebel-isg.0.Start.val39`:

| Value | Mode |
|---:|---|
| 0 | NOTBETRIEB |
| 1 | BEREITSCHAFT |
| 3 | TAGBETRIEB |
| 4 | ABSENKBETRIEB |
| 5 | WARMWASSER |
| 11 | AUTOMATIK |
| 14 | HANDBETRIEB |

The adapter writes the numeric value expected by the target state.

## RAM-sparender Zeitplanmodus

Ab Version 0.6.5 läuft der Adapter im ioBroker-Modus `schedule`. Er bleibt nicht dauerhaft aktiv, sondern startet nach dem Instanz-Zeitplan, prüft den Kalender einmal, schreibt bei Bedarf die Betriebsart und beendet sich danach wieder. Den Rhythmus stellst du in der Instanzplanung ein.

## Warmwasserprogramm (ab 0.7.0)

Der neue Reiter **Warmwasser** ist standardmäßig deaktiviert und steuert das
Wochenprogramm der LWZ 403 SOL/ISG über die Servicewelt, unabhängig von den
bestehenden Betriebsart-Regeln. Die Unterstützung anderer ISG-Modelle ist
nicht nachgewiesen.

- Familienkalender: ab 0.7.1 bevorzugt die iCal-Adresse (basic.ics) im lokalen
  Konfigurationsfeld hinterlegen. Die Adresse hat Vorrang und wird geschützt
  gespeichert; der Datenpunkt bleibt leer. Alternativ den Datenpunkt für die
  heutigen Termine unter `calendar.0` auswählen (JSON-Array; oft
  `calendar.0.<Kalender>.1.events`). Bei einem iCal-Fehler wird nicht auf alte
  Daten zurückgefallen. Ganztägige und zeitlich begrenzte Ereignisse, die
  den heutigen Kalendertag in Europe/Berlin überlappen, werden berücksichtigt.
- Urlaub: Titel enthält „Urlaub“. Ein aktiver Eintrag „Urlaub abwesend“
  hat Vorrang, auch vor Feiertagen. Nur heutige Termine werden ausgewertet.
- Feiertage: öffentliche iCal-URL und konfigurierbare Titel-Liste für
  Baden-Württemberg. Die Liste ist keine automatische Rechtsprüfung.
- ISG-Adresse, Benutzer und Passwort in der Instanzkonfiguration eingeben.
  Das Passwort wird über ioBroker verschlüsselt und geschützt gespeichert.
- Beide Testmodi zunächst aktiv lassen. Die Zustände unter `warmwater.*`
  zeigen Grund, Soll- und Ist-Programm sowie Fehler an.

| Standardprofil | Warmwasser-Komfortzeit |
|---|---|
| Mo–Do | 05:30–07:30, 16:00–22:00 |
| Fr | 05:30–07:30, 13:00–22:00 |
| Sa–So | 07:00–22:00 |
| Urlaub zu Hause oder Feiertag | 07:00–22:00 |

Alle Zeiten sind konfigurierbar; Sommer-/Wetterprofile sind noch nicht
implementiert. Der Adapter berechnet bei jedem Zeitplanlauf das gesamte
Wochenprogramm und überschreibt nur für den heutigen Wochentag die
Standardzeiten bei Urlaub/Feiertag. Beim nächsten Tag gilt wieder der
entsprechende Standard bzw. die neue Tagesregel. Manuelle Abweichungen
vom konfigurierten Programm werden im Livebetrieb überschrieben.

Der Adapter liest das Programm vor jedem Schreibvorgang, sichert das
ursprüngliche Programm vor der ersten Änderung in
`warmwater.originalProgram`, schreibt nur bei Abweichungen und prüft das
Ergebnis durch erneutes Auslesen. Bei ungültigen Kalenderdaten, fehlender
Feiertagsabfrage oder unbekanntem ISG-Seitenformat wird nicht geschrieben.
Die beiden Testmodi müssen deaktiviert sein, damit ein Schreibvorgang erfolgt.
Ein Fehler nach einem gesendeten Speichervorgang erfordert ggf. manuelle
Kontrolle der ISG. Die Deaktivierung lässt das zuletzt geschriebene
Wochenprogramm unverändert; ggf. manuell wiederherstellen.

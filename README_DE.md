# ioBroker.heizungsmodi – Dokumentation

[English documentation](README.md)

Der Adapter automatisiert die Betriebsart einer Heizung anhand von Kalenderterminen und kann zusätzlich das Warmwasser-Wochenprogramm einer Stiebel Eltron LWZ 403 SOL mit ISG steuern.

## Neu in Version 0.8.2: Kalendertermine mit Uhrzeit

Die **gemeinsamen Regeln** berücksichtigen jetzt die genaue Start- und Endzeit von Terminen (Europe/Berlin). Unter **Regeln** steht der neue **Rückkehrvorlauf (Minuten)**, standardmäßig 120. Das bisherige Verhalten ganztägiger Termine und der getrennten Steuerung bleibt erhalten.

Beispiele bei den Standardregeln und Rückkehrvorlauf 120 Minuten:

| Eintrag im Familienkalender | Verhalten |
|---|---|
| Urlaub, 12:00–18:00 | Bis 12 Uhr Standard, 12–18 Uhr Zu-Hause-Profil, danach wieder Standard. Heizungsmodus AUTOMATIK. |
| Urlaub abwesend, ab 12 Uhr bis zu einem späteren Tag | Bis 12 Uhr Standard, ab 12 Uhr Bereitschaft und keine Komfortzeiten, bis zum Rückkehrvorlauf. |
| Urlaub abwesend, Rückkehr heute 12:00 | Bis 10 Uhr Bereitschaft und keine Komfortzeiten, ab 10 Uhr AUTOMATIK und Warmwasser-Vorbereitung, ab 12 Uhr Zu-Hause-Profil (standardmäßig bis 22 Uhr). |
| Urlaub abwesend, ganztägig | Ganzer Tag Bereitschaft, keine Komfortzeiten. Kein vorgezogener Rückkehrzeitpunkt. |
| Feiertag und gleichzeitig Abwesenheit | Abwesenheit hat bei den Standardprioritäten Vorrang, außerhalb der Abwesenheit Zu-Hause-Profil. |

Der Rückkehrvorlauf gilt für Regeln mit dem Profil **Keine Komfortzeiten** und einem Termin mit Uhrzeit: Die Vorbereitung kann auch außerhalb der normalen Komfortzeiten beginnen und über Mitternacht reichen. Sie beginnt nicht vor dem Terminbeginn. Bei einem kürzeren Termin als dem Vorlauf entfällt daher die Bereitschaftsphase. Bei 0 Minuten beginnt das Zu-Hause-Profil erst bei Rückkehr. Andere gleichzeitig passende Regeln behalten ihre Priorität. Nach Ende eines normalen Urlaubstermins gilt wieder das Standardprofil, sofern keine andere Regel passt.

Die Betriebsart wird bei der nächsten Ausführung umgestellt, standardmäßig alle 15 Minuten. Das ISG-Programm für den heutigen Tag wird bereits beim ersten erfolgreichen Lauf anhand aller bekannten heutigen Terminabschnitte geplant; andere Wochentage bleiben bei den saisonalen Standardzeiten. Das ISG nutzt ein 15-Minuten-Raster: Eine teilweise abwesende Viertelstunde bleibt ohne Komfort, sonst kann die Vorbereitung oder das Zu-Hause-Profil auf die ganze Viertelstunde erweitert werden. Sind mehr als drei Komfortfenster erforderlich, bleibt das Warmwasserprogramm unverändert und der Fehler wird gemeldet; der Heizungsmodus wird unabhängig davon verarbeitet. Eine tatsächliche Warmwassertemperatur zur Rückkehr kann der Adapter nicht garantieren.

Für diese Funktion die direkte Familien-iCal-Adresse verwenden (empfohlen). Bei calendar.0 müssen die Termine eindeutige Start- und Endzeitangaben enthalten; reine Titel werden als ganztägig behandelt. Ein State, der nur heutige Termine enthält, kann einen Rückkehrvorlauf über Mitternacht nicht zuverlässig abbilden.

## Neu in Version 0.8.0: gemeinsame Steuerung und Sommerprofil

Die neue Betriebsart ist **optional**. Ein Update allein aktiviert sie nicht und verändert keine bisherigen Regeln oder Zugangsdaten.

### Einrichtung und Umstieg

1. Im Reiter **Allgemein** die gemeinsame Kalendersteuerung aktivieren. Den neuen **Gemeinsamer Testmodus** eingeschaltet lassen. Der bisherige allgemeine Dry-Run und der Warmwasser-Testmodus bleiben ebenfalls verfügbar.
2. Unter **Kalender** den vorhandenen Familienkalender prüfen. Die bisherige geschützte Warmwasser-iCal-URL und der alternative Datenpunkt wurden dorthin verschoben; der gespeicherte Wert bleibt erhalten. Die gemeinsame Steuerung verwendet genau diese Quelle, nicht die alte separate Betriebsart-iCal-URL. Die optionalen Feiertagseinstellungen stehen ebenfalls unter Kalender.
3. Unter **Regeln** die gemeinsame Tabelle prüfen. Die alten Betriebsart-Regeln bleiben gespeichert und sind bei deaktivierter gemeinsamer Steuerung wieder sichtbar.
4. Unter **Warmwasser** die ISG-Zugangsdaten, das Standard-Winterprofil und das Sonderprofil prüfen; Warmwassersteuerung aktivieren, wenn sie genutzt werden soll.
5. Optional die automatische Sommersteuerung aktivieren, den Außentemperatur-Datenpunkt sowie die beiden Schaltschwellen und Sommerzeiten einstellen.
6. Speichern und prüfen. Erst nach einem erfolgreichen Test alle relevanten Testmodi deaktivieren: allgemeiner Dry-Run, gemeinsamer Dry-Run und (bei aktivem Warmwasser) Warmwasser-Dry-Run. Jeder dieser Schalter schützt im gemeinsamen Modus beide Ausgänge.

### Gemeinsame Kalender-Regeln

Die für den heutigen Kalendertag und den Rückkehrvorlauf relevanten Einträge werden aus dem Familienkalender gelesen. Die höchste zur jeweiligen Uhrzeit passende Priorität bestimmt **beide** Aktionen. Die Standardregeln sind editierbar; Groß-/Kleinschreibung wird ignoriert.

| Priorität | Kalender-Titel | Vergleich | Heizungsmodus | Warmwasserprofil |
|---:|---|---|---|---|
| 300 | Urlaub abwesend | enthält | 1 – BEREITSCHAFT | Keine Komfortzeiten |
| 200 | Urlaub | enthält | 11 – AUTOMATIK | Zu Hause/Feiertag |
| 100 | Feiertag | ist gleich | 11 – AUTOMATIK | Zu Hause/Feiertag |
| Standard | Kein Treffer | – | 11 – AUTOMATIK (einstellbar) | Sommer/Winter |

Bei Bedarf kann der Titelvergleich auf „ist gleich“ geändert werden. Abwesenheit muss eine höhere Priorität als Urlaub und Feiertage haben. Das optionale öffentliche Feiertags-iCal wird bei Bedarf geprüft; ein erkannter Feiertag zählt als zusätzlicher Titel „Feiertag“. Ein entsprechender Titel im Familienkalender funktioniert auch ohne öffentliche Feiertagsquelle.

Die alte Vorlauf-/Ende-Verschiebung gilt nur für die getrennte Betriebsart-Steuerung. Die gemeinsamen Regeln berücksichtigen die genauen Terminzeiten und den eigenen Rückkehrvorlauf. Der Standardmodus kann auch „Unverändert“ sein; dann erfolgt keine automatische Rückkehr aus Bereitschaft. Der voreingestellte Modus AUTOMATIK stellt nach Abwesenheit die Betriebsart wieder her.

**Abwesenheit:** Bei ganztägiger Abwesenheit werden für den aktuellen Tag alle drei Komfort-Zeitfenster als ungenutzt (`128;128`) gesetzt; bei Terminen mit Uhrzeit entfallen die Komfortzeiten nur während des betreffenden Abschnitts vor der Rückkehrvorbereitung. Der gewählte Heizungsmodus wird zur nächsten Ausführung geschrieben. Das leere Tagesprogramm wurde per simuliertem ISG getestet, noch nicht an einer realen LWZ. Es ist keine vollständige Abschaltung des Geräts oder Garantie, dass keine Warmwasserbereitung stattfindet (z. B. Eco-Sollwert oder Gerätefunktionen). Bereitschaft betrifft auch die Raumheizung. Vor dem Livebetrieb im Testmodus prüfen und danach das Verhalten der Anlage kontrollieren. Außerhalb von Abwesenheit, Rückkehr und anderen Sonderprofilen bleibt das Saison-Standardprogramm erhalten.

Nach einer gültigen gemeinsamen Kalenderentscheidung werden Heizungsmodus und ISG-Programm separat ausgeführt; ein Gerätefehler bei einem Ausgang soll den anderen nicht blockieren. Fehler beim Ermitteln der gemeinsamen Entscheidung verhindern beide Schreibvorgänge. Bei Kalenderfehlern kann eine zuvor gesetzte Betriebsart bestehen bleiben; `result.lastError` und `warmwater.lastError` kontrollieren.

### Temperaturgeführtes Sommerprofil (optional)

| Einstellung | Voreinstellung |
|---|---|
| Automatisches Sommerprofil | Aus – bewusst aktivieren |
| Außentemperatur-Datenpunkt | `javascript.0.Wetterstation.Aussentemperatur` (an eigene Installation anpassen) |
| Wechsel zu Sommer | ab 20 °C |
| Wechsel zu Winter | unter 18 °C |
| Maximal zulässiges Alter des Sensorwerts | 120 Minuten |
| Sommer Mo–Do, Fr, Sa–So | jeweils 16:00–22:00 |

Beide Grenzwerte und alle drei Sommer-Zeitfenster sind frei einstellbar. Die Sommergrenze muss höher als die Wintergrenze sein. Bei Werten zwischen beiden Grenzen bleibt die zuletzt gewählte Saison erhalten (Hysterese), auch nach einem Adapter-Neustart. Bei fehlendem, nicht bestätigtem, ungültigem oder veraltetem Sensorwert bleibt die zuletzt gespeicherte Saison erhalten; ohne bisherige Saison gilt Winter. Der letzte gültige Temperaturwert wird weiterhin angezeigt, deshalb zusätzlich den Temperaturstatus beachten. Bei deaktivierter Sommerautomatik gilt Winter.

Die Saison bestimmt die Standardzeiten für **alle sieben Wochentage**. Eine gewinnende Regel „Zu Hause/Feiertag“ oder „Keine Komfortzeiten“ überschreibt nur den relevanten Abschnitt des heutigen Tages (bei ganztägigen Terminen den ganzen Tag), also auch im Sommer. Beim nächsten erfolgreichen Tageswechsel wird der vorherige Wochentag mit den aktuellen Standardzeiten wiederhergestellt. Die Sommerautomatik ändert keine Heizungs-Betriebsart.

Kontrolle unter `heizungsmodi.0.warmwater.*`:
- `season`: summer oder winter.
- `outdoorTemperature`: zuletzt gültige Außentemperatur in °C, als Text.
- `temperatureStatus`: valid, disabled oder unavailable mit beibehaltener Saison.
- `seasonLastChange`: Zeitpunkt der letzten Änderung der berechneten Saison (ISO UTC).
- `profile`: standard, home oder off.
- `status`, `reason`, `desiredProgram`, `currentProgram`, `lastError`: berechnetes und tatsächlich verifiziertes Programm.

Diese Statuswerte werden auch im Testmodus berechnet, aber die Anlage wird nicht umgestellt. Die folgenden Abschnitte beschreiben zusätzlich die ältere getrennte Steuerung und die allgemeinen Prüf- und Zeitprofile.

## 1. Was passiert bei jedem Start?

Der Adapter läuft im ioBroker-Zeitplanmodus (`schedule`). Der Standard-Zeitplan lautet `*/15 * * * *` (alle 15 Minuten, einschließlich 00:00 Uhr). Der tatsächlich eingestellte Instanz-Zeitplan und ein laufender ioBroker-Host bestimmen den nächsten Start. Die Instanz beendet sich nach der Prüfung und läuft nicht dauerhaft im Hintergrund.

Bei deaktivierter gemeinsamer Steuerung gilt der bisherige Ablauf:

1. Zuerst werden die vorhandenen Kalenderregeln für die Heizungs-Betriebsart ausgewertet und bei Bedarf der konfigurierte Ziel-Datenpunkt geschrieben.
2. Ist die Warmwassersteuerung aktiviert, werden anschließend der Familienkalender und gegebenenfalls der Feiertagskalender ausgewertet.
3. Das gewünschte Warmwasser-Wochenprogramm wird berechnet, mit dem ISG verglichen und nur bei einer Abweichung im Livebetrieb geschrieben.
4. Die Instanz beendet sich bis zum nächsten geplanten Start. `info.connection = false` zwischen den Läufen ist daher normal.

In der getrennten Steuerung sind die beiden Funktionen unabhängig: Ein Warmwasser-Kalendereintrag allein setzt keine Heizungs-Betriebsart; umgekehrt ersetzt ein Betriebsartwechsel nicht das Warmwasser-Wochenprogramm.

## 2. Getrennte Betriebsart-Steuerung: Einrichtung und Regeln

Im Reiter **Allgemein**:

- Ziel-State (bei Stiebel ISG standardmäßig `stiebel-isg.0.Start.val39`) auswählen.
- Allgemeinen Dry-Run zunächst eingeschaltet lassen. Befehle werden normalerweise mit `ack=false` geschrieben.
- Optional Vorlauf vor Terminbeginn und Verschiebung des Terminendes einstellen (negativer Wert = früheres Ende). Diese Einstellungen betreffen die Betriebsart-Regeln, nicht die Warmwasser-Tagesauswertung.
- Optional eine Standard-Betriebsart für den Fall konfigurieren, dass keine Regel zutrifft. Ohne diese Option bleibt die Betriebsart unverändert, wenn keine Regel zutrifft. Ohne aktive Regeln wird die Prüfung übersprungen.

Im Reiter **Kalender** die Kalender-ID und iCal-Adresse (basic.ics, nicht Embed-URL) hinterlegen. Die Adresse der bestehenden Betriebsart-Funktion wird lesbar gespeichert; sie sollte nicht öffentlich geteilt werden. Ältere Konfigurationen können zusätzliche ioBroker-State- oder iCal-Quellen enthalten.

Im Reiter **Regeln** aktivierte Regeln für die passende Kalender-ID anlegen. Vergleiche: enthält, ist gleich, beginnt mit, endet mit oder regulärer Ausdruck. Die höchste numerische Priorität gewinnt.

Beispiel für Regeln (Betriebsarten sind frei konfigurierbar, dies ist keine Vorgabe):

| Kalender-ID | Feld | Vergleich | Suchtext | Betriebsart | Priorität |
|---|---|---|---|---|---:|
| Familie | Titel | enthält | Urlaub abwesend | ABSENKBETRIEB | 200 |
| Familie | Titel | enthält | Urlaub | AUTOMATIK | 100 |

Die in der Admin-Oberfläche angebotenen Stiebel-ISG-Betriebsarten:

| Wert | Bezeichnung |
|---:|---|
| 0 | NOTBETRIEB |
| 1 | BEREITSCHAFT |
| 3 | TAGBETRIEB |
| 4 | ABSENKBETRIEB |
| 5 | WARMWASSER |
| 11 | AUTOMATIK |
| 14 | HANDBETRIEB |

Die Zuordnung über `common.states` des Ziel-States wird berücksichtigt. Vor Livebetrieb unter `heizungsmodi.0.result.*` prüfen: `activeRule`, `matchedEvent`, `currentMode` (berechneter Sollwert), `lastWrite`, `lastError` und `lastEvaluation`.

## 3. Warmwasser: Einrichtung

Unter **Warmwasser** (ab Version 0.7.0) ist die Funktion standardmäßig ausgeschaltet.

1. Warmwassersteuerung aktivieren.
2. Warmwasser-Testmodus und allgemeinen Dry-Run eingeschaltet lassen.
3. Im Reiter **Kalender**: bevorzugt die iCal-Adresse direkt im Feld **Familienkalender – iCal-URL** eintragen (ab Version 0.7.1). Diese hat Vorrang vor dem alternativen `calendar.0`-Datenpunkt. Die URL wird geschützt gespeichert; eine private Kalenderadresse gehört nicht in Logs, Screenshots oder GitHub.
4. Alternativ einen State mit den heutigen JSON-Terminen auswählen (oft `calendar.0.<Kalender>.1.events`, bitte das Datum des States prüfen). Der State muss bestätigte, gültige Daten für den heutigen Tag enthalten.
5. ISG-Basisadresse (z. B. `http://192.168.x.x`), Benutzer und Passwort eintragen. Das Passwort wird verschlüsselt gespeichert.
6. Urlaubs-/Abwesenheitsbegriffe, Feiertagsabfrage und Zeitprofile kontrollieren.
7. Speichern und die Instanz ausführen lassen. Die Status- und Programm-States prüfen; erst dann beide Testmodi für den Livebetrieb deaktivieren.

Der Adapter ist auf das ISG-Warmwasserprogramm der LWZ 403 SOL ausgelegt. Andere Modelle/ISG-Seitenformate sind nicht verifiziert. Die Kommunikation erfolgt direkt mit dem ISG: Warmwasserprogramm `/?s=3,1`, Speicherung über `/save.php`. Ein vorhandener stiebel-isg-Adapter ist dafür nicht erforderlich.

## 4. Warmwasser: Entscheidungslogik in der getrennten Steuerung

Die Warmwasserfunktion berücksichtigt den aktuellen Kalendertag in der Zeitzone Europe/Berlin. Sowohl ganztägige als auch zeitlich begrenzte Familienkalendereinträge, die diesen Tag überlappen, werden berücksichtigt. Bei einem ganztägigen iCal-Termin ist DTEND exklusiv: Für Urlaub einschließlich 8. Januar muss der Termin den 8. Januar abdecken (DTEND = 9. Januar).

Die Priorität gilt von oben nach unten:

| Priorität | Wenn der Termin-Titel ... | Datenpunkt reason | Warmwasserprogramm |
|---:|---|---|---|
| 1 | „Urlaub abwesend“ enthält | `vacation-away` | Standard für alle Wochentage |
| 2 | „Urlaub“ enthält | `vacation-home` | Sonderprofil heute |
| 3 | an einem erkannten Feiertag kein Urlaub/Abwesenheit vorliegt | `holiday` | Sonderprofil heute |
| 4 | keine dieser Bedingungen zutrifft | `normal` | Standard für alle Wochentage |

Die Titel werden ohne Beachtung der Groß-/Kleinschreibung verglichen. Die Suchbegriffe lassen sich konfigurieren.

**Wichtig bei „Urlaub abwesend“ in der getrennten Steuerung:** Das Standardprogramm bleibt aktiv bzw. wird wiederhergestellt, auch wenn am selben Tag „Urlaub“ eingetragen ist oder ein Feiertag vorliegt. Nur die gemeinsame Steuerung bietet das Profil ohne Komfortzeiten. Auch dieses ist keine vollständige Abschaltung des Warmwassers. Die Betriebsart kann unabhängig über eine separate, höher priorisierte Regel angepasst werden.

Feiertage: Der Adapter lädt bei Bedarf den konfigurierten öffentlichen HTTPS-iCal-Feed. Standardmäßig ist eine Namensliste für Baden-Württemberg eingestellt; andere Feiertage/Gedenktage werden nur bei passender Konfiguration berücksichtigt. Das Ergebnis wird für den Tag gespeichert, sofern URL und Namensliste unverändert sind. Bei erkanntem Urlaub oder Abwesenheit wird keine Feiertagsabfrage benötigt. Die Liste ist keine automatische Rechtsprüfung.

## 5. Warmwasser: Zeitprofile

| Profil | Standardmäßige Komfortzeiten |
|---|---|
| Montag–Donnerstag | 05:30–07:30 und 16:00–22:00 |
| Freitag | 05:30–07:30 und 13:00–22:00 |
| Samstag–Sonntag | 07:00–22:00 |
| Urlaub zu Hause/Feiertag | 07:00–22:00 |

Alle vier Profile sind editierbar, im Format `05:30-07:30, 16:00-22:00`. Pro Tag sind ein bis drei sortierte, nicht überlappende Zeitfenster im 15-Minuten-Raster erlaubt. Direkt angrenzende Zeitfenster müssen zusammengefasst werden.

**Das sind Komfort-Zeitfenster und keine Garantie, dass der Speicher innerhalb der gesamten Zeit eine bestimmte Temperatur erreicht.** Die ISG-Solltemperaturen, Betriebsart und das Heizgerät entscheiden über die eigentliche Warmwasserbereitung. Außerhalb der Komfortzeiten gelten die Einstellungen der Heizungsanlage. Der Adapter verändert keine Temperaturen, keine Hygieneprogramme und kein Heizungs-Zeitprogramm. Ab 0.8.0 sind alternative Sommerzeiten mit optionaler Temperaturautomatik verfügbar (siehe oben).

### Beispiel: Mehrtägiger Urlaub über den Jahreswechsel

Angenommen, „Urlaub“ ist vom 30.12.2026 bis einschließlich 08.01.2027 eingetragen und es gilt das Winterprofil:

| Prüfung (Europe/Berlin) | Ergebnis |
|---|---|
| Mi, 30.12. | Mittwoch 07:00–22:00; alle übrigen Tage Standard |
| Do, 31.12., erster erfolgreicher Lauf nach Mitternacht | Mittwoch wieder 05:30–07:30 und 16:00–22:00; Donnerstag 07:00–22:00 |
| Fr, 01.01. | Donnerstag wieder Standard; Freitag 07:00–22:00 |
| Sa/So, 02.–03.01. | Wochenende bereits standardmäßig 07:00–22:00; der vorherige abweichende Wochentag wird zurückgesetzt |
| Mo–Fr, 04.–08.01. | Jeweils nur der aktuelle Wochentag 07:00–22:00 |
| Sa, 09.01., nach Ende des Termins | Alle Tage wieder im Standardprofil (Freitag wieder 05:30–07:30 und 13:00–22:00) |
| Mo, 11.01. | Normaler Werktagsbetrieb |

Das komplette Wochenprogramm wird immer aus den konfigurierten Saison-Standardwerten neu aufgebaut. Nur der heutige Wochentag wird bei Urlaub zu Hause oder Feiertag (und bei gemeinsamer Steuerung auch Abwesenheit) überschrieben. In der gemeinsamen Steuerung werden Termine mit Uhrzeit und der Rückkehrvorlauf innerhalb des heutigen Tages berücksichtigt. Zukünftige Urlaubstage werden nicht vorab eingetragen. Beim nächsten erfolgreichen Tageswechsel wird der vorherige Wochentag auf Standard gesetzt. Manuelle Abweichungen werden im Livebetrieb überschrieben.

## 6. Warmwasser: Wie wird geschrieben?

1. Aktuelle Kalenderdaten und Format der Zeitprofile prüfen.
2. Alle 21 Zeitfelder (drei Zeitfenster je Wochentag) des ISG auslesen.
3. Soll- und Ist-Programm vergleichen. Sind sie identisch, erfolgt kein neuer Schreibvorgang.
4. Im Testmodus wird das abweichende Sollprogramm nur in ioBroker angezeigt. Es erfolgt kein Speichern im ISG.
5. Vor der ersten tatsächlichen Änderung wird das ursprüngliche Wochenprogramm in `warmwater.originalProgram` gesichert und die Sicherung überprüft.
6. Nur bei Abweichung und deaktivierten Testmodi wird das komplette Wochenprogramm gespeichert. Der Adapter prüft die Antwort der ISG und liest das Ergebnis erneut aus.
7. Bei erfolgreichem Rücklesen wird der Status `updated and verified` gesetzt.

Wenn der Familienkalender nicht geladen oder nicht ausgewertet werden kann, wird nicht auf alte Daten oder eine andere Quelle ausgewichen. Ein Fehler bei einer erforderlichen Feiertagsabfrage oder ungültige Zeiten verhindern Änderungen. Ein nicht erkanntes ISG-Format verhindert das Schreiben des Warmwasserprogramms; bei gemeinsamer Steuerung kann die unabhängige Heizungsmodus-Aktion bereits erfolgt sein. Ein Fehler **nach** dem Speichern kann bedeuten, dass das Programm bereits verändert wurde: Dann den tatsächlichen Stand im ISG manuell überprüfen.

## 7. Warmwasser: Kontrolle und Fehlerdiagnose

Unter **Objekte → heizungsmodi.0 → warmwater**:

| Datenpunkt | Bedeutung |
|---|---|
| `status` | Ergebnis der letzten Prüfung (siehe unten) |
| `reason` | `normal`, `vacation-home`, `vacation-away`, `holiday`, `return-home` (Rückkehr bzw. Vorbereitung); bei gemeinsamer Steuerung Grund zum Prüfzeitpunkt |
| `lastEvaluation` | Zeitpunkt der letzten aktivierten Prüfung (ISO-Zeitstempel in UTC) |
| `lastError` | Letzte Fehlermeldung; leer, wenn die Prüfung keinen Fehler gemeldet hat |
| `currentProgram` | Zuletzt gelesenes bzw. nach Schreiben verifiziertes Wochenprogramm |
| `desiredProgram` | Berechnetes Soll-Wochenprogramm einschließlich aller heutigen Terminabschnitte |
| `originalProgram` | Gesicherter Stand vor der ersten Live-Änderung; dient zur manuellen Wiederherstellung |
| `holidayCache` | Tagesbezogener Feiertags-Cache (kann während Urlaub leer bleiben) |

| status | Bedeutung |
|---|---|
| `disabled` | Warmwassersteuerung deaktiviert |
| `DRY-RUN: would update` | Änderung erforderlich, aber nur Test; nichts geschrieben |
| `already set` | Ist- und Sollprogramm sind gleich, nichts geschrieben |
| `updated and verified` | Änderung gespeichert und durch erneutes Auslesen bestätigt |
| `error` | Fehler; `lastError` und Protokoll prüfen |

Die Programme werden in JSON gespeichert. Beispiel: `{"name":"val304","value":"28;88"}` entspricht dem ersten Zeitfenster am Mittwoch (28 × 15 Minuten = 07:00, 88 × 15 Minuten = 22:00). `128;128` ist ein ungenutztes Zeitfenster, kein Uhrzeitwert.

Beachte bei einem Fehler, dass zuvor gesetzte Werte wie `reason`, `currentProgram` oder `desiredProgram` teilweise vom vorherigen Lauf stammen können; immer zuerst `status`, `lastError` und `lastEvaluation` prüfen.

Eine Prüfung wird beim Instanzstart durchgeführt. Die Instanz über ioBroker starten bzw. den nächsten geplanten Lauf abwarten. Der historische State `control.forceEvaluation` ist im Zeitplanbetrieb kein zuverlässiger sofortiger Start, da zwischen den Läufen kein Prozess läuft.

**Deaktivieren:** Beim Abschalten der Warmwassersteuerung bleibt das zuletzt gespeicherte Programm im ISG bestehen. Soll wieder der Standard bzw. das ursprüngliche Programm gelten, dieses vor bzw. nach dem Abschalten entsprechend wiederherstellen. Der Adapter schreibt den Sicherungsstand nicht automatisch zurück.

## 8. Installation und Aktualisierung

Auf dem ioBroker-Host:

```bash
iobroker url radebold/ioBroker.heizungsmodi
```

Danach die Instanzkonfiguration kontrollieren. Bei älteren Installationen mit Code 25 den Adapternamen explizit angeben:

```bash
iobroker url https://github.com/radebold/ioBroker.heizungsmodi.git heizungsmodi --debug
```

Bei bestehender Instanz ist kein erneutes Anlegen erforderlich. Konfiguration vor Änderungen sichern.

## 9. Hilfe

Seit Version 0.8.1 wird diese Dokumentation direkt im Reiter **Hilfe** der Instanzkonfiguration angezeigt und ist auch ohne Internetverbindung verfügbar. Die Anzeigesprache folgt der Admin-Sprache. Die GitHub-Links stehen zusätzlich zur Verfügung. Das allgemeine Fragezeichen des ioBroker-Admin kann weiterhin auf das zentrale Adapterverzeichnis führen; für nicht dort gelistete Adapter kann der Link fehlschlagen.

[Änderungen](CHANGELOG.md) · [Fehler melden](https://github.com/radebold/ioBroker.heizungsmodi/issues) · [Lizenz](LICENSE)

## Rollladen-Sonderzeiten (0.9.0)

Der optionale Reiter **Rollläden** verwendet dieselbe Familienkalender-Quelle wie Warmwasser/gemeinsame Regeln. Heizungs- und Warmwasserregeln bleiben getrennt von den Rollladen-Ausnahmen. Die Funktion ist nach dem Update deaktiviert und im Testmodus. Für live müssen der allgemeine und der Rollladen-Testmodus aus sein.

| Kalendertitel (Beispiel) | Nur Mo–Fr | Wohnen | Schlafen | Kinder |
| --- | --- | --- | --- | --- |
| Kind 1 krank;Kind 2 krank | Ja | | | 10:00 |
| Elternteil 1 krank;Elternteil 2 krank | Ja | | 10:00 | |
| Ausschlafen | Nein | 12:00 | 12:00 | 12:00 |

Die zwei Krankheitsregeln sind deaktivierte Vorlagen: Namen in der eigenen Instanzkonfiguration ersetzen und die Zeilen aktivieren. Titel werden exakt und ohne Beachtung der Groß-/Kleinschreibung verglichen. Ganztägige und mehrtägige Termine werden ausgewertet; Termine mit Uhrzeit nur, wenn sie den Vormittag vor 10 Uhr überlappen. Pro Bereich zählt die späteste passende Uhrzeit. Neujahr kann jährlich automatisch alle drei Bereiche verzögern. Manuelle Sonderzeiten über `shutters.manualDate` (YYYY-MM-DD) und `shutters.manualLiving`, `shutters.manualSleep`, `shutters.manualChildren` (HH:MM) ergänzen die Kalenderregeln. Zeiten 06:00–14:00, leer = unverändert. Eine Sonderzeit darf das normale Öffnen nicht vorziehen. Bereits gesetzte Verzögerungen bleiben bis zum nächsten Tag erhalten. Der Zeitplan der Instanz (standardmäßig alle 15 Minuten) kann einen neu eingetragenen Termin erst beim nächsten Lauf berücksichtigen; nach der frühesten regulären Öffnungszeit wird keine neue Verschiebung gesetzt.

Der Adapter ändert ausschließlich die zwölf skalaren W-/WE-Öffnungszeitfelder (Min/Max) von Shuttercontrol 3.0.x, niemals die Aktoren, Öffnungsbuttons, Schließzeiten oder Alarmkonfiguration. Externe Konfigurationsänderungen sind kein dokumentierter Live-Zeitsteuerungsdienst und können Shuttercontrol neu starten. Bei gesetztem oder nicht verlässlich lesbarem Alarm wird keine Konfiguration geschrieben. Ein separat zeitlich begrenzter Frostalarm muss bei späteren Öffnungszeiten weiterhin ausreichend lange schützen; der Adapter verändert ihn nicht. Originalwerte werden vor dem Schreiben in `shutters.backup` gesichert und am Folgetag wiederhergestellt; unerwartete externe Änderungen führen zum Abbruch statt zum Überschreiben. Deaktivieren bei ausgeschaltetem Testmodus stellt die Sicherung beim nächsten Lauf wieder her. Wird ein Testmodus eingeschaltet, sind auch Rücksetzungen blockiert. Die Instanz nicht deinstallieren, solange eine Sicherung aktiv ist. Nach Kalenderfehlern werden alte Ausnahmen wiederhergestellt, aktuelle bereits gesetzte Verzögerungen bleiben erhalten. `shutters.desired` zeigt die geplanten Felder, `shutters.status` den Zustand und `shutters.lastError` Fehler. Die Rückleseprüfung prüft die Konfigurationswerte, nicht die tatsächliche Rollladenfahrt. Vor Livebetrieb die lokale Shuttercontrol-Konfiguration sichern und ein kontrolliertes Testfenster wählen.

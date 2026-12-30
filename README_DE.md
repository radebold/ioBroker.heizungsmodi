# ioBroker.heizungsmodi – Dokumentation

[English documentation](README.md)

Der Adapter automatisiert die Betriebsart einer Heizung anhand von Kalenderterminen und kann zusätzlich das Warmwasser-Wochenprogramm einer Stiebel Eltron LWZ 403 SOL mit ISG steuern.

## 1. Was passiert bei jedem Start?

Der Adapter läuft im ioBroker-Zeitplanmodus (`schedule`). Der Standard-Zeitplan lautet `*/15 * * * *` (alle 15 Minuten, einschließlich 00:00 Uhr). Der tatsächlich eingestellte Instanz-Zeitplan und ein laufender ioBroker-Host bestimmen den nächsten Start. Die Instanz beendet sich nach der Prüfung und läuft nicht dauerhaft im Hintergrund.

1. Zuerst werden die vorhandenen Kalenderregeln für die Heizungs-Betriebsart ausgewertet und bei Bedarf der konfigurierte Ziel-Datenpunkt geschrieben.
2. Ist die Warmwassersteuerung aktiviert, werden anschließend der Familienkalender und gegebenenfalls der Feiertagskalender ausgewertet.
3. Das gewünschte Warmwasser-Wochenprogramm wird berechnet, mit dem ISG verglichen und nur bei einer Abweichung im Livebetrieb geschrieben.
4. Die Instanz beendet sich bis zum nächsten geplanten Start. `info.connection = false` zwischen den Läufen ist daher normal.

Die beiden Funktionen sind unabhängig: Ein Warmwasser-Kalendereintrag allein setzt keine Heizungs-Betriebsart; umgekehrt ersetzt ein Betriebsartwechsel nicht das Warmwasser-Wochenprogramm.

## 2. Betriebsart: Einrichtung und Regeln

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
3. Familienkalender: bevorzugt die iCal-Adresse direkt im Feld **Familienkalender – iCal-URL** eintragen (ab Version 0.7.1). Diese hat Vorrang vor dem alternativen `calendar.0`-Datenpunkt. Die URL wird geschützt gespeichert; eine private Kalenderadresse gehört nicht in Logs, Screenshots oder GitHub.
4. Alternativ einen State mit den heutigen JSON-Terminen auswählen (oft `calendar.0.<Kalender>.1.events`, bitte das Datum des States prüfen). Der State muss bestätigte, gültige Daten für den heutigen Tag enthalten.
5. ISG-Basisadresse (z. B. `http://192.168.x.x`), Benutzer und Passwort eintragen. Das Passwort wird verschlüsselt gespeichert.
6. Urlaubs-/Abwesenheitsbegriffe, Feiertagsabfrage und Zeitprofile kontrollieren.
7. Speichern und die Instanz ausführen lassen. Die Status- und Programm-States prüfen; erst dann beide Testmodi für den Livebetrieb deaktivieren.

Der Adapter ist auf das ISG-Warmwasserprogramm der LWZ 403 SOL ausgelegt. Andere Modelle/ISG-Seitenformate sind nicht verifiziert. Die Kommunikation erfolgt direkt mit dem ISG: Warmwasserprogramm `/?s=3,1`, Speicherung über `/save.php`. Ein vorhandener stiebel-isg-Adapter ist dafür nicht erforderlich.

## 4. Warmwasser: Entscheidungslogik

Die Warmwasserfunktion berücksichtigt den aktuellen Kalendertag in der Zeitzone Europe/Berlin. Sowohl ganztägige als auch zeitlich begrenzte Familienkalendereinträge, die diesen Tag überlappen, werden berücksichtigt. Bei einem ganztägigen iCal-Termin ist DTEND exklusiv: Für Urlaub einschließlich 8. Januar muss der Termin den 8. Januar abdecken (DTEND = 9. Januar).

Die Priorität gilt von oben nach unten:

| Priorität | Wenn der Termin-Titel ... | Datenpunkt reason | Warmwasserprogramm |
|---:|---|---|---|
| 1 | „Urlaub abwesend“ enthält | `vacation-away` | Standard für alle Wochentage |
| 2 | „Urlaub“ enthält | `vacation-home` | Sonderprofil heute |
| 3 | an einem erkannten Feiertag kein Urlaub/Abwesenheit vorliegt | `holiday` | Sonderprofil heute |
| 4 | keine dieser Bedingungen zutrifft | `normal` | Standard für alle Wochentage |

Die Titel werden ohne Beachtung der Groß-/Kleinschreibung verglichen. Die Suchbegriffe lassen sich konfigurieren.

**Wichtig bei „Urlaub abwesend“:** Das Standardprogramm bleibt aktiv bzw. wird wiederhergestellt, auch wenn am selben Tag „Urlaub“ eingetragen ist oder ein Feiertag vorliegt. Es gibt derzeit kein individuelles Abwesenheitsprofil und keine automatische Abschaltung des Warmwassers. Die Betriebsart kann unabhängig über eine separate, höher priorisierte Regel angepasst werden.

Feiertage: Der Adapter lädt bei Bedarf den konfigurierten öffentlichen HTTPS-iCal-Feed. Standardmäßig ist eine Namensliste für Baden-Württemberg eingestellt; andere Feiertage/Gedenktage werden nur bei passender Konfiguration berücksichtigt. Das Ergebnis wird für den Tag gespeichert, sofern URL und Namensliste unverändert sind. Bei erkanntem Urlaub oder Abwesenheit wird keine Feiertagsabfrage benötigt. Die Liste ist keine automatische Rechtsprüfung.

## 5. Warmwasser: Zeitprofile

| Profil | Standardmäßige Komfortzeiten |
|---|---|
| Montag–Donnerstag | 05:30–07:30 und 16:00–22:00 |
| Freitag | 05:30–07:30 und 13:00–22:00 |
| Samstag–Sonntag | 07:00–22:00 |
| Urlaub zu Hause/Feiertag | 07:00–22:00 |

Alle vier Profile sind editierbar, im Format `05:30-07:30, 16:00-22:00`. Pro Tag sind ein bis drei sortierte, nicht überlappende Zeitfenster im 15-Minuten-Raster erlaubt. Direkt angrenzende Zeitfenster müssen zusammengefasst werden.

**Das sind Komfort-Zeitfenster und keine Garantie, dass der Speicher innerhalb der gesamten Zeit eine bestimmte Temperatur erreicht.** Die ISG-Solltemperaturen, Betriebsart und das Heizgerät entscheiden über die eigentliche Warmwasserbereitung. Außerhalb der Komfortzeiten gelten die Einstellungen der Heizungsanlage. Der Adapter verändert keine Temperaturen, keine Hygieneprogramme und kein Heizungs-Zeitprogramm. Sommer-/Wetterprofile sind noch nicht implementiert.

### Beispiel: Mehrtägiger Urlaub über den Jahreswechsel

Angenommen, „Urlaub“ ist vom 30.12.2026 bis einschließlich 08.01.2027 eingetragen:

| Prüfung (Europe/Berlin) | Ergebnis |
|---|---|
| Mi, 30.12. | Mittwoch 07:00–22:00; alle übrigen Tage Standard |
| Do, 31.12., erster erfolgreicher Lauf nach Mitternacht | Mittwoch wieder 05:30–07:30 und 16:00–22:00; Donnerstag 07:00–22:00 |
| Fr, 01.01. | Donnerstag wieder Standard; Freitag 07:00–22:00 |
| Sa/So, 02.–03.01. | Wochenende bereits standardmäßig 07:00–22:00; der vorherige abweichende Wochentag wird zurückgesetzt |
| Mo–Fr, 04.–08.01. | Jeweils nur der aktuelle Wochentag 07:00–22:00 |
| Sa, 09.01., nach Ende des Termins | Alle Tage wieder im Standardprofil (Freitag wieder 05:30–07:30 und 13:00–22:00) |
| Mo, 11.01. | Normaler Werktagsbetrieb |

Das komplette Wochenprogramm wird immer aus den konfigurierten Standardwerten neu aufgebaut. Nur der heutige Wochentag wird bei Urlaub zu Hause oder Feiertag überschrieben. Zukünftige Urlaubstage werden nicht vorab eingetragen. Beim nächsten erfolgreichen Tageswechsel wird der vorherige Wochentag auf Standard gesetzt. Manuelle Abweichungen werden im Livebetrieb überschrieben.

## 6. Warmwasser: Wie wird geschrieben?

1. Aktuelle Kalenderdaten und Format der Zeitprofile prüfen.
2. Alle 21 Zeitfelder (drei Zeitfenster je Wochentag) des ISG auslesen.
3. Soll- und Ist-Programm vergleichen. Sind sie identisch, erfolgt kein neuer Schreibvorgang.
4. Im Testmodus wird das abweichende Sollprogramm nur in ioBroker angezeigt. Es erfolgt kein Speichern im ISG.
5. Vor der ersten tatsächlichen Änderung wird das ursprüngliche Wochenprogramm in `warmwater.originalProgram` gesichert und die Sicherung überprüft.
6. Nur bei Abweichung und deaktivierten Testmodi wird das komplette Wochenprogramm gespeichert. Der Adapter prüft die Antwort der ISG und liest das Ergebnis erneut aus.
7. Bei erfolgreichem Rücklesen wird der Status `updated and verified` gesetzt.

Wenn der Familienkalender nicht geladen oder nicht ausgewertet werden kann, wird nicht auf alte Daten oder eine andere Quelle ausgewichen. Ein Fehler bei einer erforderlichen Feiertagsabfrage, ungültige Zeiten oder ein nicht erkanntes ISG-Format verhindern ebenfalls Änderungen. Ein Fehler **nach** dem Speichern kann bedeuten, dass das Programm bereits verändert wurde: Dann den tatsächlichen Stand im ISG manuell überprüfen.

## 7. Warmwasser: Kontrolle und Fehlerdiagnose

Unter **Objekte → heizungsmodi.0 → warmwater**:

| Datenpunkt | Bedeutung |
|---|---|
| `status` | Ergebnis der letzten Prüfung (siehe unten) |
| `reason` | `normal`, `vacation-home`, `vacation-away`, `holiday` |
| `lastEvaluation` | Zeitpunkt der letzten aktivierten Prüfung (ISO-Zeitstempel in UTC) |
| `lastError` | Letzte Fehlermeldung; leer, wenn die Prüfung keinen Fehler gemeldet hat |
| `currentProgram` | Zuletzt gelesenes bzw. nach Schreiben verifiziertes Wochenprogramm |
| `desiredProgram` | Berechnetes Soll-Wochenprogramm |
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

Ab Version 0.7.2 ist diese Dokumentation direkt über den Reiter **Hilfe** in der Instanzkonfiguration verlinkt. Das allgemeine Fragezeichen des ioBroker-Admin kann auf das zentrale Adapterverzeichnis führen; für nicht dort gelistete Adapter kann der Link fehlschlagen. Der eigene Hilfereiter führt direkt zu GitHub und ist nicht von einem Eintrag im zentralen Verzeichnis abhängig.

[Änderungen](CHANGELOG.md) · [Fehler melden](https://github.com/radebold/ioBroker.heizungsmodi/issues) · [Lizenz](LICENSE)

package recipe

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSummary(t *testing.T) {
	long := "Ein Eintopf " + strings.Repeat("mit Linsen und Möhren ", 10) + "zum Schluss."
	cases := []struct{ name, in, want string }{
		{"empty", "", ""},
		{"blank", " \n\t ", ""},
		{"one sentence",
			"Klassischer Kartoffelsalat mit Brühe mariniert, als Beilage zu vielen Gerichten.",
			"Klassischer Kartoffelsalat mit Brühe mariniert, als Beilage zu vielen Gerichten."},
		{"first of several", "Schnell gemacht! Dazu passt Brot. Guten Appetit?", "Schnell gemacht!"},
		{"question", "Wer mag keine Pfannkuchen? Hier ist das Rezept.", "Wer mag keine Pfannkuchen?"},
		{"ellipsis", "Fast wie bei Oma… nur schneller.", "Fast wie bei Oma…"},
		{"no punctuation", "Omas Apfelkuchen mit Streuseln", "Omas Apfelkuchen mit Streuseln"},
		{"line break first", "Herzhaft und deftig\nPasst zu Bier. Und zu Wein.", "Herzhaft und deftig"},
		{"crlf", "Sommerlich\r\nmit Minze.", "Sommerlich"},
		{"leading blank lines", "\n\n  Ein Klassiker.  Seit Jahren.", "Ein Klassiker."},
		{"collapses whitespace", "Mit   viel\tKnoblauch.", "Mit viel Knoblauch."},
		{"dot inside a number", "Mit 1.5 kg Mehl backen. Dann ruhen lassen.", "Mit 1.5 kg Mehl backen."},
		// A naive split: an abbreviation ends the sentence.
		{"abbreviation", "Mit Kräutern, z. B. Petersilie.", "Mit Kräutern, z."},
		{"long", long, "Ein Eintopf " + strings.TrimSpace(strings.Repeat("mit Linsen und Möhren ", 6)) + " mit Linsen und…"},
	}
	for _, c := range cases {
		got := summary(c.in)
		if got != c.want {
			t.Errorf("%s: summary(%q) = %q, want %q", c.name, c.in, got, c.want)
		}
		if n := utf8.RuneCountInString(got); n > summaryLimit {
			t.Errorf("%s: %d runes, want at most %d", c.name, n, summaryLimit)
		}
	}
}

func TestSummaryOneLongWord(t *testing.T) {
	got := summary(strings.Repeat("ä", 300))
	if want := strings.Repeat("ä", summaryLimit-1) + "…"; got != want {
		t.Errorf("summary = %q, want %q", got, want)
	}
}

package demo

import "embed"

// The embedded collection pictures are derived: `mise run demo-collections`
// scales the originals in assets/demo-collections/seed. A folder is a
// sampleCollections slug and holds 1.jpg; a focus point is the collection's
// `focus` in sampleCollections.
//
//go:embed collections
var collectionPictures embed.FS

// One recipe: the cookbook page (A4) or the card (A5). Design in lib.typ.
// The recipes it links follow, each on a sheet of its own.
#import "lib.typ": recipe, setup, with-sheets
#let data = with-sheets(json("data.json"))
#set document(title: data.recipes.first().title)
#show: setup.with(data)
// One recipe needs no bookmark for its title.
#set heading(outlined: false)

#for (i, r) in data.recipes.enumerate() {
  if i > 0 { pagebreak() }
  recipe(data, i, r)
}

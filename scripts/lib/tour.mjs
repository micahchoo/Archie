// "Archie, Annotated": the exhibit in the sample library that shows Archie in Archie. Its pictures, and what stands on them.
//
// scripts/guide-pictures.mjs goes through this list, takes a picture at each stop, and asks the page where each part is. So the
// box of a note is where the button was at that moment. apps/viewer/scripts/make-tour.mts makes the library of it.
//
// The ids of the items stay (`o2`), because links lead to them. A number that is not here belonged to a picture that went.
// The order is the order of the story, and each stop is one item and one section.

const button = (where, name) => where.getByRole("button", { name }).first();

/** @typedef {{ reading: "studio" | "viewer" | "embed" | "power", text: string, tags?: string[], at?: (p: any) => any }} TourNote  `at`: absent for all of the picture. */
/** @type {{ id: string, name: string, title: string, prose: string, open: (s: any) => Promise<any>, notes: TourNote[] }[]} */
export const STOPS = [
  {
    id: "o2", name: "The library", title: "What is Archie?",
    prose: "Archie makes exhibits from pictures, recordings and maps. You write notes on them, and visitors read those notes in a web browser. This tour shows Archie in Archie. It begins in the library of a person who has just made two exhibits.",
    open: (s) => s.library(),
    notes: [
      { reading: "studio", text: "Your library holds all of your exhibits. Select one to open it.", tags: ["library"], at: (p) => button(p, /^An unread book/) },
      { reading: "studio", text: "This line says where your work is. Here it is only in this browser.", tags: ["saving"], at: (p) => p.locator(".safety-state").first() },
      { reading: "studio", text: "All work begins on this page: with your own files, with a link from a museum, or with an empty exhibit.", tags: ["library"] },
      { reading: "studio", text: "**New exhibit** asks where your pictures are, and what the title is.", tags: ["library"], at: (p) => button(p, "New exhibit") },
      { reading: "studio", text: "The search looks in titles, descriptions, credits, notes and narratives, and it knows the names of your files.", tags: ["search"], at: (p) => p.getByRole("searchbox").first() },
    ],
  },
  {
    id: "o3", name: "The items of an exhibit", title: "Put your items in order",
    prose: "An exhibit has four pages: Items, Notes, Narrative and About. This is Items. Each picture, recording or map is one item, and visitors see them in this order.",
    open: (s) => s.items(),
    notes: [
      { reading: "studio", text: "Select an item to open it and to write notes on it.", tags: ["items"], at: (p) => p.locator("button.plate").first() },
      { reading: "studio", text: "Drag an item to its new place, and visitors find it there.", tags: ["order"], at: (p) => p.locator("button.plate").nth(1) },
      { reading: "studio", text: "These menus sort the items, or show only some of them. They change what you see, and not what visitors see.", tags: ["items"], at: (p) => [p.getByRole("searchbox").first(), button(p, "Select")] },
      { reading: "studio", text: "**Select** moves, tags, hides or removes several items together.", tags: ["items"], at: (p) => button(p, "Select") },
      { reading: "power", text: "In the view **List**, the keys can move an item too: Enter on its handle, an arrow, and Enter again.", tags: ["keys"], at: (p) => p.getByRole("combobox", { name: "View items as" }) },
    ],
  },
  {
    id: "o4", name: "A note on a picture", title: "Write about a part of a picture",
    prose: "Draw a box round what you want to write about, and type. The note belongs to that place, however near or far a visitor is.",
    open: (s) => s.note(),
    notes: [
      { reading: "studio", text: "**Box** draws a rectangle, and **Outline** any other form.", tags: ["marks"], at: (p) => [button(p, "Box"), button(p, "Outline")] },
      { reading: "studio", text: "**Whole image** makes a note without a place: it is about all of the picture.", tags: ["marks"], at: (p) => button(p, "Whole image") },
      { reading: "studio", text: "This is the box of the open note. Drag a corner to correct it.", tags: ["marks"], at: (p) => [0, 1, 2, 3].map((i) => p.getByRole("button", { name: /^Corner \d of 4 of the outline/ }).nth(i)) },
      { reading: "studio", text: "Here is the text of the note. **Format** shows how to make a list, bold letters or a link.", tags: ["text"], at: (p) => p.locator(".note-editor-region").getByRole("textbox").first() },
      { reading: "studio", text: "A note can have tags. A visitor selects one to find all notes that have it.", tags: ["tags"], at: (p) => p.getByRole("textbox", { name: "Tags" }).or(p.getByRole("combobox", { name: "Tags" })).first() },
      { reading: "studio", text: "**Done** closes the note. Archie saved it already.", tags: ["saving"], at: (p) => button(p.locator(".note-editor-region"), "Done") },
      { reading: "power", text: "Ctrl+Z takes back the last thing that you did (⌘Z on a Mac). These arrows do the same.", tags: ["keys"], at: (p) => p.getByRole("group", { name: "Edit history" }) },
      { reading: "power", text: "With a tool in your hand, hold Space and drag to move the picture.", tags: ["keys"], at: (p) => [button(p, "Zoom out"), button(p, "Fit")] },
    ],
  },
  {
    id: "o5", name: "The readings of an exhibit", title: "When people do not agree",
    prose: "Two people can read the same picture in two ways. Each way is a reading, with its own name and its own notes. Archie keeps them side by side, and does not mix them.",
    open: (s) => s.readings(),
    notes: [
      { reading: "studio", text: "This exhibit has two readings: what is on the page, and what it could mean.", tags: ["readings"], at: (p) => p.getByRole("dialog", { name: "Readings" }) },
      { reading: "studio", text: "Each reading has a name, a colour and a form. You see them on its notes.", tags: ["readings"], at: (p) => p.getByRole("textbox", { name: "Name" }).first() },
      { reading: "viewer", text: "Visitors see the general notes with each reading, and choose which reading they want.", tags: ["readings"] },
    ],
  },
  {
    id: "o6", name: "The narrative of an exhibit", title: "Tell a story",
    prose: "A narrative takes visitors from one item to the next. Each section is a title, a few words, and one item beside them. You read such a section now.",
    open: (s) => s.narrative(),
    notes: [
      { reading: "studio", text: "All sections, in their order. Drag one to another place.", tags: ["narrative"], at: (p) => p.locator("nav, ol, ul").filter({ hasText: "Women in green water" }).filter({ hasNotText: "Other pages" }).first() },
      { reading: "studio", text: "Write here. It looks as it does for visitors.", tags: ["narrative"], at: (p) => [p.getByRole("textbox", { name: "Title of section 1" }), p.getByRole("textbox", { name: /section 1/i }).nth(1)] },
      { reading: "studio", text: "**Set the view** shows only a part of the item. The frame on the picture is that part.", tags: ["narrative"], at: (p) => button(p, "Set the view") },
      { reading: "studio", text: "**Add a section** begins with nothing, or with a note that you wrote before.", tags: ["narrative"], at: (p) => p.getByRole("button", { name: "Add a section" }).last() },
    ],
  },
  {
    id: "o7", name: "A recording with notes", title: "Write about a moment",
    prose: "A note on a recording has a beginning and an end. The same is true for a film, and there it can have a box on the picture too.",
    open: (s) => s.recording(),
    notes: [
      { reading: "studio", text: "Drag over the sound to write about that part.", tags: ["recordings"], at: (p) => p.locator(".wave").first() },
      { reading: "studio", text: "Or listen, press **Mark start** when the moment begins, and **Add note** when it ends.", tags: ["recordings"], at: (p) => [button(p, "Mark start"), button(p, /^Add note/)] },
      { reading: "studio", text: "Correct the time here.", tags: ["recordings"], at: (p) => [p.getByRole("textbox", { name: "Start" }), p.getByRole("textbox", { name: "End" })] },
      { reading: "studio", text: "Do you have the spoken words in a file? **Add captions** makes a note of each line.", tags: ["recordings"], at: (p) => button(p, "Add captions") },
    ],
  },
  {
    id: "o9", name: "A new map", title: "Write on a map",
    prose: "A map is an item like the others. You choose the area that visitors see, and a note stays at its place on the earth.",
    open: (s) => s.map(),
    notes: [
      { reading: "studio", text: "What you see here is what visitors see first. Drag it, or zoom.", tags: ["maps"], at: (p) => p.getByRole("application") },
      { reading: "studio", text: "Four areas that are ready.", tags: ["maps"], at: (p) => [button(p, "Whole world"), button(p, "Contiguous US")] },
      { reading: "viewer", text: "The map itself comes from OpenStreetMap, so a visitor needs a connection to see it.", tags: ["maps"] },
    ],
  },
  {
    id: "o10", name: "A link to another note", title: "Link one note to another",
    prose: "A note can lead to a note on another picture, to an item, or to an exhibit. Select the words that become the link, and choose where it leads.",
    open: (s) => s.cite(),
    notes: [
      { reading: "studio", text: "Type a word of what you want to link to.", tags: ["links"], at: (p) => p.getByRole("dialog").last().locator("input").first() },
      { reading: "studio", text: "Notes, items and exhibits of your whole library are in one list.", tags: ["links"], at: (p) => p.getByRole("dialog").last() },
      { reading: "power", text: "Ctrl+K opens this window while you write (⌘K on a Mac).", tags: ["keys"] },
    ],
  },
  {
    id: "o12", name: "Four ways to add media", title: "Bring in more",
    prose: "An item can be a file of yours, a page from a museum, a picture that stays on its own website, or a map.",
    open: (s) => s.addMedia(),
    notes: [
      { reading: "studio", text: "Pictures, sound and film from your computer, one by one or a whole folder.", tags: ["media"], at: (p) => button(p, /^From this computer/) },
      { reading: "studio", text: "Many museums and libraries give a IIIF link for a book. Archie gets its pages, and the pictures stay with them.", tags: ["media"], at: (p) => button(p, /^From a IIIF link/) },
      { reading: "studio", text: "Do you have the names and dates in a table? Bring them in here, for all items at once.", tags: ["media"], at: (p) => button(p, "Import metadata…") },
    ],
  },
  {
    id: "o13", name: "The question before a publish", title: "Put it on the web",
    prose: "Archie makes a website that needs no server of its own. You choose where it goes, and Archie sends nothing before you press Publish.",
    open: (s) => s.publish(),
    notes: [
      { reading: "studio", text: "GitHub Pages is free. You need an account there.", tags: ["publishing"], at: (p) => p.locator("label").filter({ hasText: "GitHub Pages" }).first() },
      { reading: "studio", text: "Or take the website as a folder, and give it to a web host.", tags: ["publishing"], at: (p) => p.locator("label").filter({ hasText: "A folder on this computer" }).first() },
      { reading: "studio", text: "Archie takes private data out of your photos before it writes them, for example where they were taken.", tags: ["privacy"], at: (p) => p.getByText(/^Archie takes private data out/).first() },
    ],
  },
  {
    id: "o15", name: "The first page for visitors", title: "What visitors see first",
    prose: "From here on you see what visitors see. The website begins with your exhibits.",
    open: (s) => s.gallery(),
    notes: [
      { reading: "viewer", text: "Each card is an exhibit.", tags: ["gallery"], at: (p) => p.locator("a.card").first() },
      { reading: "viewer", text: "The search finds exhibits, items and notes.", tags: ["search"], at: (p) => p.getByRole("searchbox").first() },
      { reading: "viewer", text: "A visitor can also look at all items together.", tags: ["gallery"], at: (p) => p.getByRole("group", { name: "Gallery view" }) },
    ],
  },
  {
    id: "o16", name: "An item, as visitors see it", title: "Look closely",
    prose: "The picture is large, and the notes are beside it. A visitor can come as near as the picture allows.",
    open: (s) => s.reader(),
    notes: [
      { reading: "viewer", text: "Select a note, and the picture moves to its place.", tags: ["notes"], at: (p) => [p.locator(".notes-list").first(), p.locator(".notes-list").last()] },
      { reading: "viewer", text: "Or select the mark on the picture, and its note opens.", tags: ["notes"], at: (p) => p.locator('[id^="archie-region-"]').first() },
      { reading: "viewer", text: "Choose a reading here.", tags: ["readings"], at: (p) => [p.getByRole("radio").first(), p.getByRole("radio").last()] },
      { reading: "viewer", text: "**Share** gives a link to exactly what is on the screen.", tags: ["links"], at: (p) => button(p, "Share") },
      { reading: "power", text: "The keys + and − work as these buttons do, when the picture has the focus.", tags: ["keys"], at: (p) => [button(p, "Zoom out"), button(p, "Zoom in")] },
    ],
  },
  {
    id: "o17", name: "A narrative, as visitors see it", title: "Follow the story",
    prose: "The words move, and the picture follows them. This is the section that you saw before, on the page where it was written.",
    open: (s) => s.story(),
    notes: [
      { reading: "viewer", text: "Scroll, or select a title. The picture goes to the part that the section is about.", tags: ["narrative"], at: (p) => p.locator(".sections").first() },
      { reading: "viewer", text: "The notes of the item are here too, behind the story.", tags: ["notes"], at: (p) => p.getByRole("group", { name: "Show sections or notes" }) },
      { reading: "viewer", text: "A section shows only a part when its author chose one. A visitor can still go to all of the picture.", tags: ["narrative"] },
    ],
  },
  {
    id: "o19", name: "The search for visitors", title: "Find a word",
    prose: "The search looks in all notes of an exhibit, and it leads to the place on the picture.",
    open: (s) => s.search(),
    notes: [
      { reading: "viewer", text: "Type a word, or a tag.", tags: ["search"], at: (p) => p.getByRole("dialog").last().locator("input").first() },
      { reading: "viewer", text: "Each result has the name of its item. Select it to go there.", tags: ["search"], at: (p) => p.getByRole("dialog").last() },
      { reading: "power", text: "The key / opens the search from any page.", tags: ["keys"] },
    ],
  },
  {
    id: "o21", name: "Two readings side by side", title: "Compare two readings",
    prose: "Here are both readings of one flower. Each has its own colour and its own form, on the picture and in the list.",
    open: (s) => s.compare(),
    notes: [
      { reading: "viewer", text: "Choose the two readings here.", tags: ["readings"], at: (p) => [p.getByLabel("First reading"), p.getByLabel("Second reading")] },
      { reading: "viewer", text: "What each of them says, one under the other.", tags: ["readings"], at: (p) => [p.locator(".notes-list").first(), p.locator(".notes-list").nth(1)] },
      { reading: "viewer", text: "The two marks are on almost the same place, and their forms tell them apart.", tags: ["readings"], at: (p) => p.locator('[id^="archie-region-"]').first() },
    ],
  },
  {
    id: "o1", name: "An exhibit in another web page", title: "Put it in your own page",
    prose: "An exhibit can also stand in a page that you have already, such as a blog or the page of a course. You copy one file and a few lines of code. This is the end of the tour.",
    open: (s) => s.embed(),
    notes: [
      { reading: "embed", text: "This is the page of somebody else, with its own words and letters.", tags: ["embed"], at: (p) => p.locator("header") },
      { reading: "embed", text: "And this is the exhibit in it. All of it works here: the notes, the story and the search.", tags: ["embed"], at: (p) => p.locator("archie-viewer") },
      { reading: "embed", text: "The code for the page is on the last screen after an export.", tags: ["embed"] },
      { reading: "power", text: "The wheel moves the page, and not the picture. Hold Ctrl to zoom the picture (⌘ on a Mac).", tags: ["keys"], at: (p) => p.locator("archie-viewer").locator("canvas").first() },
    ],
  },
];

export const READINGS = [
  { id: "studio", name: "Studio", description: "For the person who makes an exhibit.", colour: "#d98a2b" },
  { id: "viewer", name: "Viewer", description: "What visitors see and can do.", colour: "#2bb0a6" },
  { id: "embed", name: "Embed", description: "An exhibit in another web page.", colour: "#7c5cff" },
  { id: "power", name: "Power", description: "Keys, and things that you do not see at first.", colour: "#e0567a" },
];

export const TITLE = "Archie, Annotated";
export const SUMMARY = `Archie shows Archie: ${STOPS.length} pictures of it, with notes on what each part does. Read it as a story, or choose what you want to know: how to make an exhibit, what visitors see, or the keys.`;

# Chat: raw conversation

Chats, ink and whiteboards (Zhinü D0460): per person, not shared by default, side by side:

- `chats/`: one file per chat (a unique id, so they merge cleanly); `index.json` lists them, each with the cell
  it is about; `trash/` holds deleted chats and `attachments/` the images.
- `ink/`: ink drawn over views and pages, one file per place.
- `whiteboards/`: whiteboards, one file each, a cell's own included (D0468).

Each records the cells it touched, so a cell's lists of chats and whiteboards are filters on these. What is worth
keeping becomes knowledge with the cell ("keep this" in the chat), so the raw conversation can go.

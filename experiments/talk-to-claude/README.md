# Talk to Claude (experiment)

Ramble about your day and Claude keeps your tasks up to date. A quick test of the idea before it's built into Custom Checkboxes properly.

- A separate plugin, so turning it off leaves Custom Checkboxes exactly as it was. It borrows that plugin's `TaskNoteService` while running.
- Uses the API key saved by Knowledge Tree on the same device.
- Can create and update tasks, add text to notes, and read any note. Can't delete tasks or rewrite notes.
- Changing 4 or more existing tasks from one message asks first. Everything can be undone, up to the last 20 requests on that device.
- Not here yet: a mic button, spoken replies, the car connector.

```
npm install          # here, and in the repo's root
npm test
npm run build        # main.js and styles.css
```

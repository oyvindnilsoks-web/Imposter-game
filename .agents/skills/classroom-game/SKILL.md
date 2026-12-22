---
name: classroom-game
description: Design and verify The Impostor classroom rounds, English, riddle and maths tasks, private roles and teacher navigation for grades 5–8. Use for changes to game rules, activities, host, board or phones.
---

# Design a classroom round

Start by playing one round with the local database. Write down what an active pupil, a pupil who is out and the teacher each do at every transition. If a pupil must ask what to do next, fix the instruction at the point of action.

| Phase | Pupil | Teacher | Exit |
| --- | --- | --- | --- |
| Ready | Check role privately | Save roles and wait for everyone | Start night |
| Night | Stay quiet and follow the phone | Check the countdown | Agreement or timeout |
| Task | Work on a short task: English, a riddle or maths | Check progress | Shared deadline |
| Talk and vote | Speak to a partner, then vote | Model the sentence once | All votes or timeout |
| Result | Look at the board | Read the result aloud | Runoff if tied, otherwise next night or end |

Keep one primary action. A runoff goes straight back to voting. Check the second tie, duel, winner and replay separately. The shield is earned again every round, protects one player picked by a separate vote (secret: only `imposter_see_role` tells the holder), and the sabotage limit is one per impostor and two in total per round. Every fourth round has a `guess` phase between the tasks and the vote. The host can remove a player who is still in at any time (`imposter_remove_player`): everything that waits for that player must go on. `imposter_games` can be read by everybody, so keep secrets (shield holder, guesses) on `imposter_players`. The pot levels are clue, extra time, revive, vote reveal, double vote and last the detective, which must stay very hard to reach. Use server deadlines and recheck eligibility inside SQL. Keep the board anonymous and compare public snapshots for equivalent actions by each role.

When a player is voted out, everybody sees the role, in both games. Nobody else's role is shown before the game is over.

## The long game

Mode `long` follows the TV series. The class is crew against impostors, never split in groups. The phase `quest` has the steps `plan`, `run`, `judge` and `talk`, and only the teacher moves it on. One mission for the whole class, approved or not.

- The teacher gives the shield to one player. It is secret, and only that phone shows it.
- After an impostor is voted out, the others can tempt a crew member instead of killing. The answer is given under Secret message.
- Every phone looks the same during a mission, and everybody has the Secret message button. Compare the phones of an impostor, a tempted player and a crew member.
- Never reveal that the last impostor is out: the night lasts its full time, and the game goes on. The detective text only says to look closer.
- In the phase `finale` everybody who is left must agree to end the game. If an impostor is left, the impostors win. If they do not agree, one more is voted out. No duel.
- Missions must be safe, measurable and possible with ordinary classroom things.

## English and inclusion

- Grade 5: model a short sentence with a single gap. Try “I trust …” before asking for a reason. Prefer familiar words and one instruction per line.
- Grade 7: add a reason or follow-up question. Try “I agree with … because …”. Keep the prompt still while both partners speak.
- Mixed groups: start with the shorter frame and invite a reason orally. Discuss clues from the game. Avoid comments about appearance, ability or personality.
- Give pupils who are out a meaningful activity. Check that it never reveals live roles. Make sure the game works with sound off and reduced motion.
- For a classroom trial, note how many pupils need help after the first round, whether both partners speak, and where the teacher hesitates. Use anonymous counts.

## Look and text

Calm surfaces, one blue action colour, red only for impostors and danger, green for the shield. No glow, gold or 3D buttons. Colours are tokens in `public/styles.css`. Norwegian is the default language and the English text is the key. In Norwegian the impostors are “forrædere” and the crew are “lojale”; a test stops the English words. Every new text goes through `t()` and needs a Norwegian entry in `public/i18n.js`. When a rule changes, update `public/manual.html` too, and tell the user if the rules video (`public/video/regler.mp4`) no longer matches.

## Verification

Run npm test in the repository root. With Playwright available, start the local server in an isolated environment using IMPOSTER_TEST_SQL=1 npm run local. Never expose this test server publicly. From a temporary directory run node /absolute/path/to/.agents/skills/classroom-game/round.cjs 5 and repeat with 7. Set CHROMIUM to a local browser executable if needed. The script creates synthetic players, advances the task deadline and writes vote and tie screenshots. Inspect them for clipped names, competing buttons and hidden messages. Stop the test server after use.

Check narrow phones separately. In the task round, open the Secret sheet as crew and as an impostor. Both must be identical and say nothing about the role. The role is shown only in `ready`; after that the button only tells who has the shield. The teacher page hides roles until Show roles is tapped. Use each sabotage once and verify one effect, an anonymous board message and no persistent role label. Check both languages. The host picks one by one or in pairs: check the join form for both, a pair (“Ola & Kari”), one student alone in a pairs game, and a change in the lobby while a form is open. Distinguish simulation, preview and classroom observations in the draft PR.

## Design references

[Forræder](https://no.wikipedia.org/wiki/Forr%C3%A6der_%28TV-serie%29) informs shared rewards and discussion. [Among Us](https://www.innersloth.com/games/among-us/) informs secret team actions and voting. Keep original classroom rules, copy and artwork.

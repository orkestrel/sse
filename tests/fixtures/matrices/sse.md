# SSE

How does `SSEParser` transition across framing, comment, field, `id`, `retry`, dispatch, overflow, and reset states?

## Reading

- Each row matches the parser's observable framing state (`from`) and the incoming `event`.
- A blank condition cell imposes no restriction on that column; `|` matches any listed scalar value.
- `holds` rows describe implemented behavior verified against `'ruled'` and `'today'`.
- All four framing states (`empty`, `partial`, `accumulating`, `carriage`) are non-terminal and mutually reachable.

## Axes

| column | part      | from                                                                                                                                                                                                                |
| ------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| from   | condition | Observable parser framing state before the event (`empty`, `partial`, `accumulating`, `carriage`)                                                                                                                   |
| event  | condition | Framing, field, or control event (`emptyChunk`, `partialLine`, `comment`, `dataField`, `metaField`, `validId`, `nulId`, `validRetry`, `invalidRetry`, `carriageEnd`, `dispatchBlank`, `flush`, `overflow`, `clear`) |
| to     | outcome   | Observable parser framing state after the event (`empty`, `partial`, `accumulating`, `carriage`)                                                                                                                    |
| output | outcome   | Dispatched result class (`event`, `nothing`, `throws`)                                                                                                                                                              |
| code   | outcome   | Error code class (`absent`, `overflow`)                                                                                                                                                                             |
| sticky | outcome   | Sticky `id`/`retry` connection state verdict (`kept`, `updated`, `cleared`)                                                                                                                                         |

## Transitions

| id     | from                                         | event         | to           | output  | code     | sticky  | why                                                                                                      | state | today |
| ------ | -------------------------------------------- | ------------- | ------------ | ------- | -------- | ------- | -------------------------------------------------------------------------------------------------------- | ----- | ----- |
| sse-1  | empty                                        | emptyChunk    | empty        | nothing | absent   | kept    | In empty state, an empty chunk emits nothing and keeps sticky state.                                     | holds |       |
| sse-2  | partial                                      | emptyChunk    | partial      | nothing | absent   | kept    | In partial state, an empty chunk preserves the buffered partial line and sticky state.                   | holds |       |
| sse-3  | accumulating                                 | emptyChunk    | accumulating | nothing | absent   | kept    | In accumulating state, an empty chunk preserves the open event and sticky state.                         | holds |       |
| sse-4  | carriage                                     | emptyChunk    | carriage     | nothing | absent   | kept    | In carriage state, an empty chunk preserves the pending carriage hold and sticky state.                  | holds |       |
| sse-5  | empty \| partial                             | partialLine   | partial      | nothing | absent   | kept    | From empty or partial, an unterminated chunk stays or enters partial without dispatching.                | holds |       |
| sse-6  | accumulating \| carriage                     | partialLine   | accumulating | nothing | absent   | kept    | From accumulating or carriage, an unterminated line enters accumulating with the open event retained.    | holds |       |
| sse-7  | empty \| partial                             | comment       | empty        | nothing | absent   | kept    | From empty or partial, a complete comment line is ignored and leaves the parser empty.                   | holds |       |
| sse-8  | accumulating \| carriage                     | comment       | accumulating | nothing | absent   | kept    | From accumulating or carriage, a comment line is ignored while keeping the open event.                   | holds |       |
| sse-9  | empty \| partial \| accumulating \| carriage | dataField     | accumulating | nothing | absent   | kept    | In any framing state, a complete data line appends to the open event without dispatching.                | holds |       |
| sse-10 | empty \| partial \| accumulating \| carriage | metaField     | accumulating | nothing | absent   | kept    | In any framing state, a complete event field updates the open event without dispatching.                 | holds |       |
| sse-11 | empty \| partial \| accumulating \| carriage | validId       | accumulating | nothing | absent   | updated | In any framing state, a valid id field updates sticky id and keeps the event open.                       | holds |       |
| sse-12 | empty \| partial \| accumulating \| carriage | nulId         | accumulating | nothing | absent   | kept    | In any framing state, an id containing NUL is voided and keeps the persisted id unchanged.               | holds |       |
| sse-13 | empty \| partial \| accumulating \| carriage | validRetry    | accumulating | nothing | absent   | updated | In any framing state, an integer retry field updates sticky retry and keeps the event open.              | holds |       |
| sse-14 | empty \| partial \| accumulating \| carriage | invalidRetry  | accumulating | nothing | absent   | kept    | In any framing state, a non-integer retry field is ignored and keeps the persisted retry unchanged.      | holds |       |
| sse-15 | empty \| partial \| accumulating \| carriage | carriageEnd   | carriage     | nothing | absent   | kept    | In any framing state, a line terminated by bare CR arms carriage hold for a split CRLF.                  | holds |       |
| sse-16 | empty                                        | dispatchBlank | empty        | nothing | absent   | kept    | In empty state, a blank line with empty data emits nothing and stays empty.                              | holds |       |
| sse-17 | partial \| accumulating                      | dispatchBlank | empty        | event   | absent   | kept    | In partial or accumulating state, a blank line dispatches the buffered event and keeps sticky state.     | holds |       |
| sse-18 | carriage                                     | dispatchBlank | accumulating | nothing | absent   | kept    | In carriage state, a leading LF is swallowed as the second half of CRLF without dispatching.             | holds |       |
| sse-19 | empty                                        | flush         | empty        | nothing | absent   | kept    | In empty state, flush emits nothing and keeps sticky state.                                              | holds |       |
| sse-20 | partial \| accumulating \| carriage          | flush         | empty        | event   | absent   | kept    | In partial, accumulating, or carriage state, flush emits the buffered data event and keeps sticky state. | holds |       |
| sse-21 | empty                                        | overflow      | empty        | throws  | overflow | kept    | In empty state, an overflow chunk throws OVERFLOW and leaves state empty.                                | holds |       |
| sse-22 | partial                                      | overflow      | partial      | throws  | overflow | kept    | In partial state, an overflow chunk throws OVERFLOW and leaves the partial line intact.                  | holds |       |
| sse-23 | accumulating                                 | overflow      | accumulating | throws  | overflow | kept    | In accumulating state, an overflow chunk throws OVERFLOW and leaves the open event intact.               | holds |       |
| sse-24 | carriage                                     | overflow      | carriage     | throws  | overflow | kept    | In carriage state, an overflow chunk throws OVERFLOW and leaves the carriage hold intact.                | holds |       |
| sse-25 | empty \| partial \| accumulating \| carriage | clear         | empty        | nothing | absent   | cleared | In any framing state, clear resets buffered lines and drops sticky id and retry state.                   | holds |       |

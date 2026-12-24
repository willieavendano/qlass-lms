# Gradebook

Teachers open a class and choose **Grades** to see every student's returned
scores, category results and overall grade. The grade CSV carries the same
calculated results. The school's official gradebook remains the record: use this
one alongside it and compare.

## What counts

A score counts when it has been **returned**, its item **counts**, it has a
**maximum**, and its item has a **category** in the current policy. (A class with
no categories pools all points.) Each cell is in exactly one state:

| State | Meaning | Effect |
| --- | --- | --- |
| Scored | A score has been returned | Counts |
| Missing | No score is recorded and nothing is handed in | None. An empty cell is never a zero |
| Not graded | Work is handed in and waiting for the teacher | None. Never overdue |
| Not returned | A score is saved privately | None until returned |
| Excused | A teacher excused this student, with a reason | None |
| Excluded | The item is set not to count | None, though its scores stay on display |

If a teacher edits a returned score privately, the returned score keeps counting
until the new one is returned. To give a zero, record a zero.

A score is shown and flagged but not counted when its item has no maximum (or a
maximum of 0) or no category. Saving a grade on an assignment with no points
stores a maximum of 100 with that grade; the gradebook does not rely on it.
Assignment points can't be edited in Qlass yet, so such an assignment can't count.

## Calculation

`calculateGrade()` in `src/lib/grade-calculation.ts` is a pure function of the
policy, items, scores and clock. The grid and the CSV's calculated columns both
use it.

- A category result is points earned ÷ points possible, or the average of the
  item percentages, depending on the policy.
- The overall is Σ(weight × category result) ÷ Σ(weight), over categories with at
  least one counted score. An empty category's weight is therefore shared among
  the others **in proportion to their weights**. With weights 20/60/20 and the
  last category empty, the first two count 25% and 75%.
- Arithmetic uses exact fractions. Each displayed result is rounded once, from
  the exact value; the overall is never built from rounded category results.

With 40% practice and 60% lab, 3/4 and 9/10 give 84%. A second practice of 0/4
gives 69%, and excusing it restores 84%.

## Policy decisions for the academic lead

These defaults apply until a class saves a policy. They are starting points, not
recommendations; the school must confirm each one.

| Field | Default | Options |
| --- | --- | --- |
| `categories` | None: one pool of points | Up to 20, with weights that total exactly 100 |
| `categoryMethod` | `TOTAL_POINTS` | `EQUAL_ITEMS` gives every item the same weight |
| `rounding` | Halves up, 1 decimal | `HALF_EVEN` or `DOWN`; 0 to 3 decimals |
| `latePenaltyPercent` | 0 | Flat deduction from points earned on late submissions |
| `missingWork` | `LEAVE_OUT` and flag | `WITHHOLD_OVERALL` once work is overdue. There is no automatic zero |
| `missingGraceDays` | 0 | Days after the due date before work is overdue |
| `extraCredit` | `NOT_COUNTED` | `CAPPED_AT_100` (per category) or `UNCAPPED` |
| `emptyCategory` | `REDISTRIBUTE` | `WITHHOLD_OVERALL` until every category has a score |

Three effects of these rules also need the lead's agreement:

| Rule | Effect today |
| --- | --- |
| Bonus items under `EQUAL_ITEMS` | A bonus weighs as much as a whole item, whatever its points. 75/100 plus a 1/1 bonus gives 175% with `UNCAPPED` and 100% with `CAPPED_AT_100`. Under `TOTAL_POINTS` it gives 76% |
| Late deduction on scores entered in the gradebook | Never applied. Only a graded submission can be late |
| Late deduction on imported work | Not applied unless the submission is marked late, which the Google Classroom import does not do |

The extra-credit rule also covers scores above their maximum, which an import can
produce. Under `NOT_COUNTED` they count as full marks and are flagged.

Any teacher of the class can save a policy. There is no academic-lead role yet.

## Data

- **`GradingPolicyVersion`**: one whole policy per row. Editing adds a version. A
  save names the version it replaces and gets a 409 if that is out of date.
- **`GradeItem`**: a gradebook column. It can stand alone (participation, a paper
  test) or belong to an assignment. An assignment gets a row only when a setting,
  excusal or score needs one.
- **`ScoreEntry`**: append-only history of scores and excusals, with who, when,
  old value, new value and reason. `sequence` decides which entry is latest.

Database triggers reject updates to policy versions and score entries. Deletes
are allowed so that removing a class or a student's account still cascades. The
triggers do not stop `DELETE` or `TRUNCATE` by someone with direct database access.

**Existing grades were not copied or changed.** `Grade` remains the source of
truth for submission scores, and saving or returning one also adds a history
entry in the same transaction. A grade from before this feature counts as usual;
its first later change records the old value. Google Classroom imports write
`Grade` directly and add no history.

A score can also be recorded for an assignment that was never handed in, such as
a zero. If the student later submits and is graded, the submission's grade
replaces it once returned. Returning feedback without points changes nothing. The CSV's original columns read submissions only, so a
score like this appears only in the calculated result.

In the CSV, text that starts with `=`, `+`, `-` or `@` gets a leading apostrophe so
that a spreadsheet does not run it as a formula. Numbers are unchanged.

Reasons are required to excuse, to remove an excusal, and to change a returned
score in the gradebook. On an assignment's grading page the reason is optional,
so the existing flow still works.

## Who sees what

Every gradebook route and the CSV require `requireTeacherInClass()`. Students and
guardians have no gradebook view, and nothing in these tables reaches them. A
student still sees only the last returned grade on an assignment. The grid leaves
out feedback and private comments.

A future student view must use `calculateGrade()` with visible items only, never
draft values, and must decide how to treat items that are hidden but count. The
grid flags those today.

| Method | Path under `/api/classes/:id` | Purpose |
| --- | --- | --- |
| GET | `/gradebook` | The grid |
| POST, PATCH | `/gradebook/items` | Add an item; change an item or an assignment's treatment |
| GET, POST | `/gradebook/scores` | One cell's history; record a score or excusal |
| GET, POST | `/gradebook/policy` | All versions; save a new one |
| GET | `/grades/export` | CSV: original columns, then calculated ones |

## Closing a term (not built)

There is no school year or term model yet. `closeBlockers()` already lists what
would stop a close: a missing maximum, an uncategorized item, a missing,
ungraded or unreturned score (including a revision waiting behind a returned
one), or no overall. A close would then:

1. store the policy version, the items with their flags, each student's scores
   and the results as an immutable snapshot, because `Grade` rows and item flags
   can change later;
2. rebuild any past report from that snapshot with `calculateGrade()`;
3. amend by adding a snapshot with a reason and reviewer, leaving the first.

Changes to an item's flags or category are not in any history yet, though they
can change a grade.

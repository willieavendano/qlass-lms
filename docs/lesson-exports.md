# Lesson exports

In Classwork → Unit Builder, save a unit or reopen a saved one. Teachers can
print the saved lesson or download its Markdown source for OpenMAIC. If another
teacher changes it, reload the unit before exporting. Neither action releases
the unit to students.

## OpenMAIC trial

The download contains the material title and body, assignment titles,
instructions and questions. Review the file for personal information, teacher
notes and third-party content before sharing it. No account fields, points,
due dates, review data or learner records are added. The file is source
material for generation, not a portable OpenMAIC classroom.

To test locally, run a separate [OpenMAIC v1.7.0](https://github.com/THU-MAIC/OpenMAIC/blob/v1.7.0/skills/openmaic/references/generate-flow.md)
instance bound only to loopback with a fixed owner (OWNER_SINGLE_USER=true)
and approved local models. Disable web search, media and narration slots in
that instance. OpenMAIC may contact configured providers or incur costs.
Use synthetic lessons for this trial. The CLI expects a dedicated local
instance without an access-code gate. For other deployments use the file in
the authorized OpenMAIC interface and keep its access controls enabled.

```sh
export OPENMAIC_LOCAL_URL=http://127.0.0.1:3001
node scripts/openmaic.mjs --submit ./qlass-unit.md
node scripts/openmaic.mjs --status JOB_ID
```

Submission uploads the file and starts one generation job. Save the returned
job ID. If the response is lost, inspect the local workspace before submitting
again to avoid a duplicate job. Review and edit the result in OpenMAIC.
Generated scenes do not flow back into Qlass. Print remains available without
OpenMAIC or any model.

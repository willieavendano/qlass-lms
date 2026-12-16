import { chromium } from "playwright";
import { strict as assert } from "node:assert";

export async function checkTeacherFlow(origin, classId, teacher, student) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const openClasswork = async (token) => {
      await page.context().clearCookies();
      await page.context().addCookies([{ name: "next-auth.session-token", value: token, url: origin }]);
      await page.goto(origin + "/class/" + classId + "/classwork");
    };
    const button = (name) => page.getByRole("button", { name });
    await openClasswork(teacher);
    await button("Unit Builder").click();
    await button(/Start from blank/).click();
    const tasks = page.getByRole("region", { name: "Assignments" });
    const reading = page.getByRole("region", { name: "Material" });
    await tasks.getByLabel("Title").fill("Measure radial acceleration");
    await tasks.getByLabel("Instructions").fill("Compare two turns.");
    await tasks.getByLabel("Assignment 1, question 1").fill("Which radius is smaller?");
    await reading.getByLabel("Title").fill("Circular motion");
    await reading.getByLabel("Reading").fill("Use a direction diagram.");
    await button("Save hidden draft").click();
    await page.getByText(/Saved as a hidden draft/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await openClasswork(student);
    await page.getByText("Track lab", { exact: true }).waitFor();
    assert.equal(await button("Unit Builder").count(), 0);
    assert.equal(await page.getByText("Measure radial acceleration").count(), 0);
    await page.setViewportSize({ width: 1240, height: 840 });
    await openClasswork(teacher);
    await button("Unit Builder").click();
    await button(/Circular motion/).click();
    await button(/Review & release/).click();
    assert.ok(await button("Release now").isDisabled());
    await page.getByRole("checkbox", { name: /I have reviewed/ }).check();
    await button("Release now").click();
    await page.getByText(/Released. The unit is now/).waitFor();
    await openClasswork(student);
    await page.getByText("Measure radial acceleration", { exact: true }).waitFor();
    await page.getByRole("link", { name: /Circular motion/ }).click();
    await page.getByText("Use a direction diagram.").waitFor();
    assert.equal(await button("Turn in").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

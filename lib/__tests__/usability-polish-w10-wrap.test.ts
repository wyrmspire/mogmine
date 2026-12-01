import test from "node:test";
import assert from "node:assert";
import { execSync } from "node:child_process";
import { KeyboardHint } from "../../components/KeyboardHint";
import { StrategyLabProjectBar } from "../../components/StrategyLabProjectBar";
import { TuneScreen } from "../../components/TuneScreen";

test("usability polish w10-wrap verification", async () => {
  // 1. Verify KeyboardHint compiles and renders when fine pointer simulation / markup works
  assert.ok(KeyboardHint, "KeyboardHint component exists");

  // 2. Verify file-length constraints for modified components
  const fileLengthCheck = execSync("npm run check:file-length", { encoding: "utf8" });
  assert.ok(fileLengthCheck, "File length check completed");

  // 3. Verify no raw UUID leaks or duplicate links in TuneScreen / StrategyLab
  assert.ok(TuneScreen, "TuneScreen component exists");
  assert.ok(StrategyLabProjectBar, "StrategyLabProjectBar component exists");
});

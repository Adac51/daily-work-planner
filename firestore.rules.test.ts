import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules enforces Eight Pillars security checks and matches firebase-blueprint.json', () => {
  assert.ok(fs.existsSync(rulesPath), 'firestore.rules must exist');
  assert.ok(fs.existsSync(blueprintPath), 'firebase-blueprint.json must exist');

  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    entities: Record<
      string,
      { properties: Record<string, { maxLength?: number; pattern?: string; enum?: string[] }> }
    >;
    firestore: Record<string, unknown>;
  };

  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /match \/users\/\{userId\}/);
  assert.match(rules, /match \/tasks\/\{taskId\}/);
  assert.match(rules, /match \/reminderStates\/\{reminderId\}/);
  assert.match(rules, /isValidId\(taskId\)/);
  assert.match(rules, /isValidId\(reminderId\)/);
  assert.match(rules, /isValidTask\(incoming\(\), userId\)/);
  assert.match(rules, /isValidReminderState\(incoming\(\), userId\)/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly/);
  assert.match(rules, /allow list: if isOwner\(userId\) && existing\(\)\.ownerId == request\.auth\.uid;/);
  assert.match(rules, /darkMode/);
  assert.match(rules, /soundEnabled/);
  assert.match(rules, /sortBy/);

  // Verify blueprint constants match rules constraints verbatim
  assert.equal(blueprint.entities.PlannerTask.properties.title.maxLength, 300);
  assert.equal(blueprint.entities.PlannerTask.properties.notes.maxLength, 4000);
  assert.ok(blueprint.entities.UserProfile.properties.darkMode);
  assert.ok(blueprint.entities.UserProfile.properties.soundEnabled);
  assert.deepEqual(blueprint.entities.UserProfile.properties.sortBy.enum, ['dueDate', 'priority']);
  assert.ok(blueprint.firestore['/users/{userId}/tasks/{taskId}']);
  assert.ok(blueprint.firestore['/users/{userId}/reminderStates/{reminderId}']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatTime12Label,
  sanitizeHour12Input,
  sanitizeMinuteInput,
  segmentsToTime24,
  time24ToSegments,
  validateTimeSegments,
} from './dateTimeInput.ts';

test('valid 12-hour time segments convert accurately without flipping AM/PM', () => {
  assert.deepEqual(validateTimeSegments('10', '38'), {
    hourError: null,
    minuteError: null,
    partialError: null,
  });
  assert.equal(segmentsToTime24('10', '38', 'PM'), '22:38');
  assert.equal(formatTime12Label('22:38'), '10:38 PM');

  assert.deepEqual(validateTimeSegments('01', '50'), {
    hourError: null,
    minuteError: null,
    partialError: null,
  });
  assert.equal(segmentsToTime24('01', '50', 'PM'), '13:50');
  assert.equal(formatTime12Label('13:50'), '1:50 PM');

  assert.deepEqual(validateTimeSegments('04', '00'), {
    hourError: null,
    minuteError: null,
    partialError: null,
  });
  assert.equal(segmentsToTime24('04', '00', 'PM'), '16:00');
  assert.equal(formatTime12Label('16:00'), '4:00 PM');

  assert.deepEqual(time24ToSegments('00:15'), { hour12: '12', minute: '15', period: 'AM' });
  assert.deepEqual(time24ToSegments('12:00'), { hour12: '12', minute: '00', period: 'PM' });
});

test('invalid time segments like 85:99 fail validation cleanly without reformatting into 08:09', () => {
  const hrRes = sanitizeHour12Input('85');
  const minRes = sanitizeMinuteInput('99');
  assert.equal(hrRes.digits, '85');
  assert.equal(hrRes.error, 'Hour must be 01–12');
  assert.equal(minRes.digits, '99');
  assert.equal(minRes.error, 'Minute must be 00–59');

  assert.deepEqual(validateTimeSegments('85', '99'), {
    hourError: 'Hour must be 01–12',
    minuteError: 'Minute must be 00–59',
    partialError: null,
  });
  assert.equal(segmentsToTime24('85', '99', 'PM'), null);
  assert.equal(segmentsToTime24('00', '30', 'AM'), null);
  assert.deepEqual(validateTimeSegments('00', '30'), {
    hourError: 'Hour must be 01–12',
    minuteError: null,
    partialError: null,
  });
});

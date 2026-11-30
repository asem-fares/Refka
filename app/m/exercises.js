// Starter exercise list (contract v1.1 section 6). The key is what workouts store; names are for show.
// Egyptian gyms mostly use the English names written in Arabic letters, so the Arabic follows that.
// A key that is not here (a member's own exercise) is stored and shown as typed.
import { lang } from './i18n.js';

export const PARTS = [
  ['chest', 'Chest', 'صدر'], ['back', 'Back', 'ضهر'], ['shoulders', 'Shoulders', 'كتف'], ['legs', 'Legs', 'رجل'],
  ['arms', 'Arms', 'دراع'], ['core', 'Core', 'بطن'], ['cardio', 'Cardio', 'كارديو'],
];

// [key, part, English, Arabic, kind]  kind: 'w' weight + reps, 'b' bodyweight reps (kg optional), 't' minutes
export const EXERCISES = [
  ['bench_press', 'chest', 'Bench press', 'بنش برس', 'w'],
  ['incline_bench', 'chest', 'Incline bench press', 'بنش عالي', 'w'],
  ['decline_bench', 'chest', 'Decline bench press', 'بنش واطي', 'w'],
  ['db_press', 'chest', 'Dumbbell press', 'ضغط دمبل', 'w'],
  ['incline_db_press', 'chest', 'Incline dumbbell press', 'ضغط دمبل عالي', 'w'],
  ['db_fly', 'chest', 'Dumbbell fly', 'فتح دمبل', 'w'],
  ['cable_fly', 'chest', 'Cable crossover', 'كروس أوفر', 'w'],
  ['pec_deck', 'chest', 'Pec deck', 'بك دك', 'w'],
  ['chest_press_machine', 'chest', 'Chest press machine', 'جهاز ضغط صدر', 'w'],
  ['push_up', 'chest', 'Push-up', 'ضغط', 'b'],
  ['dips', 'chest', 'Dips', 'متوازي', 'b'],

  ['deadlift', 'back', 'Deadlift', 'ديدلفت', 'w'],
  ['pull_up', 'back', 'Pull-up', 'عقلة', 'b'],
  ['lat_pulldown', 'back', 'Lat pulldown', 'سحب عالي', 'w'],
  ['barbell_row', 'back', 'Barbell row', 'سحب بار', 'w'],
  ['db_row', 'back', 'One-arm dumbbell row', 'سحب دمبل بإيد واحدة', 'w'],
  ['seated_row', 'back', 'Seated cable row', 'سحب أرضي', 'w'],
  ['t_bar_row', 'back', 'T-bar row', 'تي بار', 'w'],
  ['pullover', 'back', 'Pullover', 'بول أوفر', 'w'],
  ['back_extension', 'back', 'Back extension', 'ضهر سفلي', 'b'],
  ['shrug', 'back', 'Shrugs', 'ترابيس', 'w'],

  ['ohp', 'shoulders', 'Overhead press', 'ضغط كتف بار', 'w'],
  ['db_shoulder_press', 'shoulders', 'Dumbbell shoulder press', 'ضغط كتف دمبل', 'w'],
  ['shoulder_press_machine', 'shoulders', 'Shoulder press machine', 'جهاز كتف', 'w'],
  ['lateral_raise', 'shoulders', 'Lateral raise', 'رفرفة جانبي', 'w'],
  ['front_raise', 'shoulders', 'Front raise', 'رفرفة أمامي', 'w'],
  ['rear_delt_fly', 'shoulders', 'Rear delt fly', 'كتف خلفي', 'w'],
  ['face_pull', 'shoulders', 'Face pull', 'فيس بول', 'w'],
  ['upright_row', 'shoulders', 'Upright row', 'سحب للدقن', 'w'],

  ['squat', 'legs', 'Back squat', 'سكوات', 'w'],
  ['front_squat', 'legs', 'Front squat', 'سكوات أمامي', 'w'],
  ['leg_press', 'legs', 'Leg press', 'دفع رجل', 'w'],
  ['hack_squat', 'legs', 'Hack squat', 'هاك سكوات', 'w'],
  ['lunge', 'legs', 'Lunges', 'طعن', 'w'],
  ['bulgarian_split_squat', 'legs', 'Bulgarian split squat', 'بلغاري', 'w'],
  ['rdl', 'legs', 'Romanian deadlift', 'ديدلفت روماني', 'w'],
  ['leg_extension', 'legs', 'Leg extension', 'رجل أمامي', 'w'],
  ['leg_curl', 'legs', 'Leg curl', 'رجل خلفي', 'w'],
  ['hip_thrust', 'legs', 'Hip thrust', 'هيب ثرست', 'w'],
  ['calf_raise', 'legs', 'Calf raise', 'سمانة', 'w'],
  ['adductor', 'legs', 'Adductor machine', 'جهاز ضم', 'w'],
  ['abductor', 'legs', 'Abductor machine', 'جهاز فتح', 'w'],

  ['barbell_curl', 'arms', 'Barbell curl', 'باي بار', 'w'],
  ['db_curl', 'arms', 'Dumbbell curl', 'باي دمبل', 'w'],
  ['hammer_curl', 'arms', 'Hammer curl', 'هامر', 'w'],
  ['preacher_curl', 'arms', 'Preacher curl', 'باي ارتكاز', 'w'],
  ['cable_curl', 'arms', 'Cable curl', 'باي كابل', 'w'],
  ['triceps_pushdown', 'arms', 'Triceps pushdown', 'تراي كابل', 'w'],
  ['skull_crusher', 'arms', 'Skull crusher', 'تراي بار نايم', 'w'],
  ['overhead_triceps', 'arms', 'Overhead triceps extension', 'تراي فوق الراس', 'w'],
  ['close_grip_bench', 'arms', 'Close-grip bench press', 'بنش ضيق', 'w'],
  ['wrist_curl', 'arms', 'Wrist curl', 'سواعد', 'w'],

  ['plank', 'core', 'Plank', 'بلانك', 't'],
  ['crunch', 'core', 'Crunches', 'كرانشز', 'b'],
  ['leg_raise', 'core', 'Hanging leg raise', 'رفع رجل', 'b'],
  ['russian_twist', 'core', 'Russian twist', 'رشن تويست', 'b'],
  ['cable_crunch', 'core', 'Cable crunch', 'بطن كابل', 'w'],
  ['ab_wheel', 'core', 'Ab wheel', 'عجلة بطن', 'b'],

  ['treadmill', 'cardio', 'Treadmill', 'مشاية', 't'],
  ['bike', 'cardio', 'Bike', 'عجلة', 't'],
  ['elliptical', 'cardio', 'Elliptical', 'أوبتكال', 't'],
  ['rowing', 'cardio', 'Rowing machine', 'جهاز تجديف', 't'],
  ['stairs', 'cardio', 'Stair climber', 'سلم', 't'],
  ['jump_rope', 'cardio', 'Jump rope', 'نط حبل', 't'],
  ['burpees', 'cardio', 'Burpees', 'بيربي', 'b'],
];

const BY = new Map(EXERCISES.map(e => [e[0], e]));
export const exInfo = key => BY.get(key) || null;
export const exName = key => { const e = BY.get(key); return e ? (lang() === 'ar' ? e[3] : e[2]) : String(key || ''); };
export const exKind = key => { const e = BY.get(key); return e ? e[4] : 'w'; };
export const partName = k => { const p = PARTS.find(x => x[0] === k); return p ? (lang() === 'ar' ? p[2] : p[1]) : k; };

// Search matches English and Arabic names in any language, ignoring case, hamza forms and taa marbuta.
const norm = s => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[-\s]+/g, ' ').trim();
export function searchEx(q) {
  const n = norm(q);
  if (!n) return EXERCISES;
  return EXERCISES.filter(e => norm(e[2]).includes(n) || norm(e[3]).includes(n) || e[0].includes(n.replace(/ /g, '_')));
}

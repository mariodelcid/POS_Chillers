import { defaultSchedule } from '../../shared/schedule.js';

export async function getSettings(prisma) {
  let s = await prisma.audioSettings.findUnique({ where: { id: 1 } });
  if (!s) {
    s = await prisma.audioSettings.create({
      data: { id: 1, scheduleJson: JSON.stringify(defaultSchedule()), mode: 'auto', retentionDays: 7 },
    });
  }
  return { ...s, schedule: JSON.parse(s.scheduleJson) };
}

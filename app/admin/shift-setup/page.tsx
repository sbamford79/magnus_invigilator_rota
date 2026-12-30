'use client';

import { useContext, useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { SeasonContext } from '../SeasonContext';
import ShiftSetupHelp from './ShiftSetupHelp';
import styles from './help.module.css';
import { formatLongDate, parseLocalDate, toYMD } from '../../../lib/dateHelpers';

type SessionKey = 'morning' | 'mid' | 'afternoon';

type DaySession = {
  enabled: boolean;
  needed: number;
};

type ExamDay = {
  id: string;
  date: string;
  label: string;
  sessions: Record<SessionKey, DaySession>;
};

type StaffingRules = {
  candidatesPerInvigilator: number;
  additionalInvigilatorsPerRoom: number;
  minimumInvigilatorsPerRoom: number;
  singleCandidateNeedsOne: boolean;
};

type RoomStaffingRules = Record<string, StaffingRules | null>;

type ExtraShiftSlot = {
  id: string;
  examDayId: string;
  sessionKey: string;
  label: string;
  startTime: string;
  endTime: string;
  needed: number;
};

const defaultStaffingRules: StaffingRules = {
  candidatesPerInvigilator: 30,
  additionalInvigilatorsPerRoom: 1,
  minimumInvigilatorsPerRoom: 1,
  singleCandidateNeedsOne: true,
};

function calculateInvigilatorsNeeded(
  candidateCount: number,
  rules: StaffingRules
) {
  if (candidateCount < 1) return 0;
  if (candidateCount === 1 && rules.singleCandidateNeedsOne) return 1;

  return Math.max(
    rules.minimumInvigilatorsPerRoom,
    Math.ceil(candidateCount / rules.candidatesPerInvigilator) +
      rules.additionalInvigilatorsPerRoom
  );
}

function formatDateLabel(dateStr: string) {
  return formatLongDate(dateStr);
}

function formatDateTime(dateStr: string | null) {
  if (!dateStr) return 'Not published yet';

  return new Date(dateStr).toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isWeekend(d: Date) {
  return d.getDay() === 0 || d.getDay() === 6;
}

function getDatesInRange(from: string, to: string, skipWeekends: boolean) {
  const result: string[] = [];
  const current = parseLocalDate(from);
  const end = parseLocalDate(to);

  while (current <= end) {
    if (!skipWeekends || !isWeekend(current)) result.push(toYMD(current));
    current.setDate(current.getDate() + 1);
  }

  return result;
}

function getWeekFromDate(dateStr: string) {
  const base = parseLocalDate(dateStr);
  const day = base.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  base.setDate(base.getDate() + diff);

  const dates: string[] = [];

  for (let i = 0; i < 5; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    dates.push(toYMD(d));
  }

  return dates;
}

function createLocalDay(d: string): Omit<ExamDay, 'id'> {
  return {
    date: d,
    label: formatDateLabel(d),
    sessions: {
      morning: { enabled: false, needed: 0 },
      mid: { enabled: false, needed: 0 },
      afternoon: { enabled: false, needed: 0 },
    },
  };
}

function sessionLabel(session: SessionKey) {
  if (session === 'mid') return 'Mid';
  return session.charAt(0).toUpperCase() + session.slice(1);
}

const standardSessionTimes: Record<SessionKey, { start: string; end: string }> = {
  morning: { start: '09:00', end: '11:30' },
  mid: { start: '11:30', end: '13:00' },
  afternoon: { start: '13:00', end: '15:30' },
};

function sessionFromStartTime(start: string): SessionKey {
  const [hours, minutes] = (start || '00:00').split(':').map(Number);
  const startMinutes = hours * 60 + minutes;

  if (startMinutes >= 12 * 60 + 45) return 'afternoon';
  if (startMinutes >= 11 * 60) return 'mid';
  return 'morning';
}

function timeToMinutes(time: string) {
  const [hours, minutes] = (time || '00:00').split(':').map(Number);
  return hours * 60 + minutes;
}

function minutesToTime(total: number) {
  const hours = Math.floor(total / 60) % 24;
  const minutes = Math.round(total % 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function extraSessionKey(start: string) {
  return `extra_${start.replace(':', '')}`;
}

function parseDurationMinutes(value: string) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : 0;
}

export default function ShiftSetupPage() {
  const [helpOpen, setHelpOpen] = useState(false);
  const { currentSeason } = useContext(SeasonContext);

  const [days, setDays] = useState<ExamDay[]>([]);
  const [singleDate, setSingleDate] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [skipWeekends, setSkipWeekends] = useState(true);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [lastPublishedAt, setLastPublishedAt] = useState<string | null>(null);
  const [uploadingRooms, setUploadingRooms] = useState(false);
  const [staffingRules, setStaffingRules] =
    useState<StaffingRules>(defaultStaffingRules);
  const [savingRules, setSavingRules] = useState(false);
  const [identifiedRooms, setIdentifiedRooms] = useState<string[]>([]);
  const [roomStaffingRules, setRoomStaffingRules] =
    useState<RoomStaffingRules>({});
  const [savingRoomRules, setSavingRoomRules] = useState(false);
  const [extraShiftSlots, setExtraShiftSlots] = useState<ExtraShiftSlot[]>([]);
  const [pendingRoomUpload, setPendingRoomUpload] = useState<{
    headers: string[];
    rows: string[][];
    alternativeStarts: string[];
  } | null>(null);

  useEffect(() => {
    if (currentSeason?.id) {
      loadDays();
      loadSeasonPublishInfo();
      loadStaffingRules();
      loadRoomStaffingRules();
    }
  }, [currentSeason?.id]);

  async function loadStaffingRules() {
    if (!currentSeason?.id) return;

    const { data, error } = await supabase
      .from('staffing_rules')
      .select(
        'candidates_per_invigilator, additional_invigilators_per_room, minimum_invigilators_per_room, single_candidate_needs_one'
      )
      .eq('season_id', currentSeason.id)
      .maybeSingle();

    if (error) {
      setStatus(error.message);
      return;
    }

    setStaffingRules(
      data
        ? {
            candidatesPerInvigilator: data.candidates_per_invigilator,
            additionalInvigilatorsPerRoom:
              data.additional_invigilators_per_room,
            minimumInvigilatorsPerRoom: data.minimum_invigilators_per_room,
            singleCandidateNeedsOne:
              data.single_candidate_needs_one ?? true,
          }
        : defaultStaffingRules
    );
  }

  function updateStaffingRule(key: keyof StaffingRules, value: string) {
    setStaffingRules(current => ({
      ...current,
      [key]: value === '' ? 0 : Number(value),
    }));
  }

  async function saveStaffingRules() {
    if (!currentSeason?.id) return;

    if (
      !Number.isInteger(staffingRules.candidatesPerInvigilator) ||
      staffingRules.candidatesPerInvigilator < 1 ||
      !Number.isInteger(staffingRules.additionalInvigilatorsPerRoom) ||
      staffingRules.additionalInvigilatorsPerRoom < 0 ||
      !Number.isInteger(staffingRules.minimumInvigilatorsPerRoom) ||
      staffingRules.minimumInvigilatorsPerRoom < 1
    ) {
      setStatus('Enter whole numbers. Candidates and minimum must be at least 1.');
      return;
    }

    setSavingRules(true);
    setStatus('Saving staffing rules...');

    const { error } = await supabase.from('staffing_rules').upsert(
      {
        season_id: currentSeason.id,
        candidates_per_invigilator:
          staffingRules.candidatesPerInvigilator,
        additional_invigilators_per_room:
          staffingRules.additionalInvigilatorsPerRoom,
        minimum_invigilators_per_room:
          staffingRules.minimumInvigilatorsPerRoom,
        single_candidate_needs_one:
          staffingRules.singleCandidateNeedsOne,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'season_id' }
    );

    setSavingRules(false);
    setStatus(error ? error.message : 'Staffing rules saved.');
  }

  async function loadRoomStaffingRules() {
    if (!currentSeason?.id) return;

    const [{ data: roomRows, error: roomsError }, { data: ruleRows, error: rulesError }] =
      await Promise.all([
        supabase
          .from('room_requirements')
          .select('room_name')
          .eq('season_id', currentSeason.id),
        supabase
          .from('staffing_room_rules')
          .select(
            'room_name, candidates_per_invigilator, additional_invigilators_per_room, minimum_invigilators_per_room, single_candidate_needs_one'
          )
          .eq('season_id', currentSeason.id),
      ]);

    if (roomsError) {
      setStatus(roomsError.message);
      return;
    }

    const roomNames = Array.from(
      new Set(
        (roomRows ?? [])
          .map(row => row.room_name?.trim())
          .filter((name): name is string => Boolean(name))
      )
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const loadedRules: RoomStaffingRules = {};
    roomNames.forEach(roomName => {
      loadedRules[roomName] = null;
    });

    (rulesError ? [] : ruleRows ?? []).forEach(rule => {
      if (!roomNames.includes(rule.room_name)) return;

      loadedRules[rule.room_name] = {
        candidatesPerInvigilator: rule.candidates_per_invigilator,
        additionalInvigilatorsPerRoom:
          rule.additional_invigilators_per_room,
        minimumInvigilatorsPerRoom: rule.minimum_invigilators_per_room,
        singleCandidateNeedsOne:
          rule.single_candidate_needs_one ?? true,
      };
    });

    setIdentifiedRooms(roomNames);
    setRoomStaffingRules(loadedRules);
  }

  function setRoomOverride(roomName: string, enabled: boolean) {
    setRoomStaffingRules(current => ({
      ...current,
      [roomName]: enabled ? { ...staffingRules } : null,
    }));
  }

  function updateRoomStaffingRule(
    roomName: string,
    key: keyof StaffingRules,
    value: string
  ) {
    setRoomStaffingRules(current => ({
      ...current,
      [roomName]: {
        ...(current[roomName] ?? staffingRules),
        [key]: value === '' ? 0 : Number(value),
      },
    }));
  }

  async function saveRoomStaffingRules() {
    if (!currentSeason?.id) return;

    const overrides = Object.entries(roomStaffingRules).filter(
      (entry): entry is [string, StaffingRules] => entry[1] !== null
    );

    const invalidRule = overrides.some(
      ([, rules]) =>
        !Number.isInteger(rules.candidatesPerInvigilator) ||
        rules.candidatesPerInvigilator < 1 ||
        !Number.isInteger(rules.additionalInvigilatorsPerRoom) ||
        rules.additionalInvigilatorsPerRoom < 0 ||
        !Number.isInteger(rules.minimumInvigilatorsPerRoom) ||
        rules.minimumInvigilatorsPerRoom < 1
    );

    if (invalidRule) {
      setStatus('Enter valid whole numbers for every room override.');
      return;
    }

    setSavingRoomRules(true);
    setStatus('Saving room rules...');

    const { error: deleteError } = await supabase
      .from('staffing_room_rules')
      .delete()
      .eq('season_id', currentSeason.id);

    if (deleteError) {
      setSavingRoomRules(false);
      setStatus(deleteError.message);
      return;
    }

    if (overrides.length > 0) {
      const { error: insertError } = await supabase
        .from('staffing_room_rules')
        .insert(
          overrides.map(([roomName, rules]) => ({
            season_id: currentSeason.id,
            room_name: roomName,
            candidates_per_invigilator: rules.candidatesPerInvigilator,
            additional_invigilators_per_room:
              rules.additionalInvigilatorsPerRoom,
            minimum_invigilators_per_room: rules.minimumInvigilatorsPerRoom,
            single_candidate_needs_one: rules.singleCandidateNeedsOne,
          }))
        );

      if (insertError) {
        setSavingRoomRules(false);
        setStatus(insertError.message);
        return;
      }
    }

    setSavingRoomRules(false);
    setStatus('Room staffing rules saved.');
  }

  async function loadSeasonPublishInfo() {
    if (!currentSeason?.id) return;

    const { data } = await supabase
      .from('seasons')
      .select('last_published_at')
      .eq('id', currentSeason.id)
      .single();

    setLastPublishedAt(data?.last_published_at ?? null);
  }

  async function loadDays() {
    if (!currentSeason?.id) return;

    setLoading(true);
    setStatus('');

    const { data: dayRows, error: dayError } = await supabase
      .from('exam_days')
      .select('id, exam_date, label')
      .eq('season_id', currentSeason.id)
      .order('exam_date', { ascending: true });

    if (dayError) {
      setStatus(dayError.message);
      setLoading(false);
      return;
    }

    const dayIds = (dayRows ?? []).map(day => day.id);

    let sessionRows:
      | {
          exam_day_id: string;
          session_key: string;
          enabled: boolean;
          needed: number;
        }[]
      = [];

    if (dayIds.length > 0) {
      const { data, error } = await supabase
        .from('exam_sessions')
        .select('exam_day_id, session_key, enabled, needed')
        .in('exam_day_id', dayIds);

      if (error) {
        setStatus(error.message);
        setLoading(false);
        return;
      }

      sessionRows = data ?? [];

      const { data: extraRows, error: extraError } = await supabase
        .from('shift_slots')
        .select('id, exam_day_id, session_key, display_label, start_time, end_time, needed')
        .in('exam_day_id', dayIds)
        .like('session_key', 'extra_%');

      if (extraError) {
        setStatus(extraError.message);
        setLoading(false);
        return;
      }

      setExtraShiftSlots(
        (extraRows ?? []).map(row => ({
          id: row.id,
          examDayId: row.exam_day_id,
          sessionKey: row.session_key,
          label: row.display_label ?? `Extra session – ${String(row.start_time).slice(0, 5)}`,
          startTime: String(row.start_time ?? '').slice(0, 5),
          endTime: String(row.end_time ?? '').slice(0, 5),
          needed: row.needed,
        }))
      );
    } else {
      setExtraShiftSlots([]);
    }

    const mappedDays: ExamDay[] = (dayRows ?? []).map(day => {
      const sessions: Record<SessionKey, DaySession> = {
        morning: { enabled: false, needed: 0 },
        mid: { enabled: false, needed: 0 },
        afternoon: { enabled: false, needed: 0 },
      };

      sessionRows
        .filter(session => session.exam_day_id === day.id)
        .forEach(session => {
          if (
            session.session_key === 'morning' ||
            session.session_key === 'mid' ||
            session.session_key === 'afternoon'
          ) {
            sessions[session.session_key] = {
              enabled: session.enabled,
              needed: session.enabled ? session.needed ?? 0 : 0,
            };
          }
        });

      return {
        id: day.id,
        date: day.exam_date,
        label: day.label,
        sessions,
      };
    });

    setDays(mappedDays);
    setLoading(false);
  }

  async function syncShiftSlot(
    examDayId: string,
    sessionKey: SessionKey,
    sessionData: DaySession
  ) {
    const { data: existingSlot, error: lookupError } = await supabase
      .from('shift_slots')
      .select('id')
      .eq('exam_day_id', examDayId)
      .eq('session_key', sessionKey)
      .maybeSingle();

    if (lookupError) throw new Error(lookupError.message);

    if (!sessionData.enabled) {
      if (existingSlot?.id) {
        const { error: deleteError } = await supabase
          .from('shift_slots')
          .delete()
          .eq('id', existingSlot.id);

        if (deleteError) throw new Error(deleteError.message);
      }
      return;
    }

    if (sessionData.needed < 1) return;

    if (existingSlot?.id) {
      const { error: updateError } = await supabase
        .from('shift_slots')
        .update({
          needed: sessionData.needed,
          start_time: standardSessionTimes[sessionKey].start,
          end_time: standardSessionTimes[sessionKey].end,
          display_label: sessionLabel(sessionKey),
        })
        .eq('id', existingSlot.id);

      if (updateError) throw new Error(updateError.message);
    } else {
      const { error: insertError } = await supabase.from('shift_slots').insert({
        exam_day_id: examDayId,
        session_key: sessionKey,
        needed: sessionData.needed,
        published: false,
        start_time: standardSessionTimes[sessionKey].start,
        end_time: standardSessionTimes[sessionKey].end,
        display_label: sessionLabel(sessionKey),
      });

      if (insertError) throw new Error(insertError.message);
    }
  }

  function changeExtraNeeded(slotId: string, value: string) {
    const numericValue = value.replace(/\D/g, '');
    setExtraShiftSlots(current =>
      current.map(slot =>
        slot.id === slotId
          ? { ...slot, needed: numericValue === '' ? 0 : Number(numericValue) }
          : slot
      )
    );
  }

  async function saveExtraNeeded(slotId: string) {
    const slot = extraShiftSlots.find(item => item.id === slotId);
    if (!slot || slot.needed < 1) {
      setStatus('Additional session staffing must be at least 1.');
      await loadDays();
      return;
    }

    setStatus('Saving additional session...');
    const { error } = await supabase
      .from('shift_slots')
      .update({ needed: slot.needed })
      .eq('id', slotId);

    setStatus(error ? error.message : 'Additional session saved.');
    if (error) await loadDays();
  }

  async function openPrivateAssignments() {
    try {
      setStatus('Preparing private shifts...');

      for (const day of days) {
        for (const session of Object.keys(day.sessions) as SessionKey[]) {
          await syncShiftSlot(day.id, session, day.sessions[session]);
        }
      }

      window.location.href = '/admin/assign-invigilators';
    } catch (error) {
      setStatus(
        error instanceof Error
          ? `Could not prepare shifts: ${error.message}`
          : 'Could not prepare shifts'
      );
    }
  }

  async function saveDayToSupabase(day: Omit<ExamDay, 'id'>) {
    if (!currentSeason?.id) return null;

    const { data: dayRow, error: dayError } = await supabase
      .from('exam_days')
      .upsert(
        {
          season_id: currentSeason.id,
          exam_date: day.date,
          label: day.label,
        },
        { onConflict: 'season_id,exam_date' }
      )
      .select('id, exam_date, label')
      .single();

    if (dayError || !dayRow) {
      throw new Error(dayError?.message || 'Failed to save day');
    }

    const sessionRows = (Object.keys(day.sessions) as SessionKey[]).map(key => ({
      exam_day_id: dayRow.id,
      session_key: key,
      enabled: day.sessions[key].enabled,
      needed: day.sessions[key].needed || 1,
    }));

    const { error: sessionError } = await supabase
      .from('exam_sessions')
      .upsert(sessionRows, { onConflict: 'exam_day_id,session_key' });

    if (sessionError) throw new Error(sessionError.message);

    for (const key of Object.keys(day.sessions) as SessionKey[]) {
      await syncShiftSlot(dayRow.id, key, day.sessions[key]);
    }

    return {
      id: dayRow.id,
      date: dayRow.exam_date,
      label: dayRow.label,
      sessions: day.sessions,
    } as ExamDay;
  }

  async function updateSession(
    dayId: string,
    session: SessionKey,
    updates: Partial<DaySession>
  ) {
    const day = days.find(d => d.id === dayId);
    if (!day) return;

    const updatedSession = {
      ...day.sessions[session],
      ...updates,
    };

    const updatedDay: ExamDay = {
      ...day,
      sessions: {
        ...day.sessions,
        [session]: updatedSession,
      },
    };

    setDays(prev => prev.map(d => (d.id === dayId ? updatedDay : d)));

    try {
      setStatus('Saving...');

      const { error } = await supabase.from('exam_sessions').upsert(
        {
          exam_day_id: dayId,
          session_key: session,
          enabled: updatedSession.enabled,
          needed: updatedSession.needed || 1,
        },
        { onConflict: 'exam_day_id,session_key' }
      );

      if (error) {
        setStatus(error.message);
        await loadDays();
        return;
      }

      await syncShiftSlot(dayId, session, updatedSession);
      setStatus('Saved.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Save failed');
      await loadDays();
    }
  }

  async function handleNeededChange(
    dayId: string,
    session: SessionKey,
    value: string
  ) {
    const raw = value.replace(/\D/g, '');

    await updateSession(dayId, session, {
      needed: raw === '' ? 0 : Number(raw),
    });
  }

  function validateBeforePublish() {
    for (const day of days) {
      for (const session of Object.values(day.sessions)) {
        if (session.enabled && session.needed < 1) {
          alert('Please fill in all enabled sessions before publishing.');
          return false;
        }
      }
    }

    return true;
  }

  async function publishAllShifts() {
    if (!currentSeason?.id) return;
    if (!validateBeforePublish()) return;

    try {
      setStatus('Publishing all shifts...');

      const { data: seasonDays } = await supabase
        .from('exam_days')
        .select('id')
        .eq('season_id', currentSeason.id);

      const seasonDayIds = (seasonDays ?? []).map(day => day.id);

      if (seasonDayIds.length === 0) {
        setStatus('No days to publish yet.');
        return;
      }

      const { data: newlyPublishedSlots, error: newSlotsError } = await supabase
        .from('shift_slots')
        .select('id')
        .in('exam_day_id', seasonDayIds)
        .eq('published', false);

      if (newSlotsError) {
        setStatus(newSlotsError.message);
        return;
      }

      const { error: publishError } = await supabase
        .from('shift_slots')
        .update({ published: true })
        .in('exam_day_id', seasonDayIds);

      if (publishError) {
        setStatus(publishError.message);
        return;
      }

      const publishTime = new Date().toISOString();

      await supabase
        .from('seasons')
        .update({ last_published_at: publishTime })
        .eq('id', currentSeason.id);

      if ((newlyPublishedSlots ?? []).length > 0) {
        const { data: activeInvigilators } = await supabase
          .from('invigilators')
          .select('id')
          .eq('active', true);

        const { data: existingAssignments } = await supabase
          .from('shift_assignments')
          .select('invigilator_id')
          .in('shift_slot_id', newlyPublishedSlots.map(slot => slot.id));
        const alreadyAssigned = new Set(
          (existingAssignments ?? []).map(row => row.invigilator_id)
        );
        const recipients = (activeInvigilators ?? []).filter(
          invigilator => !alreadyAssigned.has(invigilator.id)
        );

        if (recipients.length > 0) {
          const { error: notificationError } = await supabase
            .from('invigilator_shift_notifications')
            .insert(
              recipients.map(invigilator => ({
                season_id: currentSeason.id,
                invigilator_id: invigilator.id,
                notification_type: 'shifts_available',
                title: 'New shifts are available',
                message:
                  'New shifts have been published. Visit Available Shifts to take a look.',
              }))
            );

          if (notificationError) {
            setStatus(
              `Shifts published, but notifications could not be created: ${notificationError.message}`
            );
            return;
          }
        }
      }

      setLastPublishedAt(publishTime);
      setStatus('All shifts published.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Publish failed');
    }
  }

  async function addOneDay(dateStr: string) {
    if (!dateStr) return;
    if (days.some(d => d.date === dateStr)) return;

    try {
      setStatus('Saving...');
      const savedDay = await saveDayToSupabase(createLocalDay(dateStr));
      if (!savedDay) return;

      setDays(prev =>
        [...prev, savedDay].sort((a, b) => a.date.localeCompare(b.date))
      );
      setStatus('Saved.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Save failed');
    }
  }

  async function addDay() {
    await addOneDay(singleDate);
    setSingleDate('');
  }

  async function addWeek() {
    if (!singleDate) return;

    const weekDates = getWeekFromDate(singleDate).filter(
      d => !days.some(day => day.date === d)
    );

    try {
      setStatus('Saving...');
      for (const dateStr of weekDates) {
        await saveDayToSupabase(createLocalDay(dateStr));
      }
      await loadDays();
      setSingleDate('');
      setStatus('Saved.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Save failed');
    }
  }

  async function addRange() {
    if (!fromDate || !toDate) return;

    const start = parseLocalDate(fromDate);
    const end = parseLocalDate(toDate);

    if (start > end) return;

    const rangeDates = getDatesInRange(fromDate, toDate, skipWeekends).filter(
      d => !days.some(day => day.date === d)
    );

    try {
      setStatus('Saving...');
      for (const dateStr of rangeDates) {
        await saveDayToSupabase(createLocalDay(dateStr));
      }
      await loadDays();
      setStatus('Saved.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Save failed');
    }
  }

async function saveRoomRequirementRows(
  headers: string[],
  parsedRows: string[][],
  acceptedExtraStarts: Set<string>
) {
  if (!currentSeason?.id) return;
  const get = (row: string[], name: string) => {
    const index = headers.indexOf(name);
    return index >= 0 ? row[index]?.replace(/"/g, '') ?? '' : '';
  };

  setUploadingRooms(true);
  setStatus('Uploading room requirements...');

  try {
    await supabase
      .from('room_requirements')
      .delete()
      .eq('season_id', currentSeason.id);

    const inserts = [];

    for (const row of parsedRows) {

      const rawDate = get(row, 'Date');

      const cleanDate = rawDate.split(' ')[0];

      if (!rawDate) continue;

      const [day, month, year] = cleanDate.split('/');

      const examDate = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

      const start = get(row, 'Start');

      const sessionKey = acceptedExtraStarts.has(start)
        ? extraSessionKey(start)
        : sessionFromStartTime(start);

      const studentCount = Number(get(row, 'NoOfCands') || '0');

      const roomName = get(row, 'Room').trim();
      const rulesForRoom = roomStaffingRules[roomName] ?? staffingRules;
      const suggestedInvigilators = calculateInvigilatorsNeeded(
        studentCount,
        rulesForRoom
      );

      inserts.push({
        season_id: currentSeason.id,
        exam_date: examDate,
        session_key: sessionKey,
        start_time: start,
        room_name: roomName,
        exam_name: get(row, 'ComponentLocalName'),
        paper_code: get(row, 'ComponentCode'),
        student_count: studentCount,
        duration_minutes: parseDurationMinutes(
          get(row, 'Length') || get(row, 'Length1') || '0'
        ),
        suggested_invigilators: suggestedInvigilators,
      });
    }

    const { error } = await supabase
      .from('room_requirements')
      .insert(inserts);

    if (error) {
      setStatus(error.message);
      return;
    }

    await loadRoomStaffingRules();
    setPendingRoomUpload(null);
    setStatus(`Uploaded ${inserts.length} room requirements.`);
  } catch (error) {
    setStatus(
      error instanceof Error ? error.message : 'Upload failed'
    );
  } finally {
    setUploadingRooms(false);
  }
}

async function uploadRoomRequirements(
  event: React.ChangeEvent<HTMLInputElement>
) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const rows = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map(row => row.trim())
      .filter(Boolean);

    if (rows.length < 2) {
      setStatus('CSV is empty.');
      return;
    }

    const headers = rows[0]
      .split(',')
      .map(header => header.replace(/"/g, '').trim());
    const parsedRows = rows.slice(1).map(rowText =>
      rowText.split(',').map(cell => cell.replace(/"/g, '').trim())
    );
    const startIndex = headers.indexOf('Start');
    const alternativeStarts = Array.from(
      new Set(
        parsedRows
          .map(row => (startIndex >= 0 ? row[startIndex] ?? '' : ''))
          .filter(start => {
            const minutes = timeToMinutes(start);
            return minutes >= 9 * 60 + 30 && minutes < 11 * 60;
          })
      )
    ).sort();

    if (alternativeStarts.length > 0) {
      setPendingRoomUpload({ headers, rows: parsedRows, alternativeStarts });
      setStatus('Alternative start time found. Choose how to handle it below.');
      return;
    }

    await saveRoomRequirementRows(headers, parsedRows, new Set());
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Upload failed');
  }
}

async function calculateRoomRequirements() {
  if (!currentSeason?.id) return;

  try {
    setStatus('Calculating session requirements...');

    const { data: rooms, error } = await supabase
      .from('room_requirements')
      .select('*')
      .eq('season_id', currentSeason.id);

    if (error) {
      setStatus(error.message);
      return;
    }

    if (!rooms || rooms.length === 0) {
      setStatus('No room requirements uploaded.');
      return;
    }

    const rowsBySession = new Map<string, typeof rooms>();
    const importedDates = new Set<string>();

    for (const room of rooms) {
      const correctedSessionKey = String(room.session_key).startsWith('extra_')
        ? room.session_key
        : sessionFromStartTime(room.start_time);
      importedDates.add(room.exam_date);

      if (room.session_key !== correctedSessionKey) {
        const { error: correctionError } = await supabase
          .from('room_requirements')
          .update({ session_key: correctedSessionKey })
          .eq('id', room.id);

        if (correctionError) throw new Error(correctionError.message);
      }

      const sessionKeyName = JSON.stringify([
        room.exam_date,
        correctedSessionKey,
      ]);
      const currentRows = rowsBySession.get(sessionKeyName) ?? [];
      currentRows.push(room);
      rowsBySession.set(sessionKeyName, currentRows);
    }

    const sessionTotals = new Map<string, number>();

    for (const [sessionKeyName, sessionRows] of Array.from(
      rowsBySession.entries()
    )) {
      const toMinutes = (time: string) => {
        const [hours, minutes] = (time || '00:00')
          .split(':')
          .map(Number);
        return hours * 60 + minutes;
      };

      const startTimes = Array.from(
        new Set(sessionRows.map(room => toMinutes(room.start_time)))
      );
      let peakNeeded = 0;

      for (const checkpoint of startTimes) {
        const cohortsByRoom = new Map<string, Map<string, number>>();

        for (const room of sessionRows) {
          const start = toMinutes(room.start_time);
          const duration = Math.max(Number(room.duration_minutes) || 0, 1);
          const end = start + duration;

          if (start <= checkpoint && end > checkpoint) {
            const roomName = String(room.room_name ?? '').trim();
            const paperCode = String(room.paper_code ?? '').trim();
            const examName = String(room.exam_name ?? '').trim();
            const cohortKey =
              paperCode.replace(/[\d\W_]+$/g, '').toLowerCase() ||
              examName.replace(/\b(?:paper|p)\s*\d+.*$/i, '').toLowerCase() ||
              `${paperCode}_${examName}`.toLowerCase();
            const roomCohorts = cohortsByRoom.get(roomName) ?? new Map();

            roomCohorts.set(
              cohortKey,
              Math.max(
                roomCohorts.get(cohortKey) ?? 0,
                Number(room.student_count) || 0
              )
            );
            cohortsByRoom.set(roomName, roomCohorts);
          }
        }

        let checkpointNeeded = 0;

        for (const [roomName, roomCohorts] of Array.from(
          cohortsByRoom.entries()
        )) {
          const studentTotal = Array.from(roomCohorts.values()).reduce(
            (sum, count) => sum + count,
            0
          );
          const rulesForRoom = roomStaffingRules[roomName] ?? staffingRules;
          checkpointNeeded += calculateInvigilatorsNeeded(
            studentTotal,
            rulesForRoom
          );
        }

        peakNeeded = Math.max(peakNeeded, checkpointNeeded);
      }

      sessionTotals.set(sessionKeyName, peakNeeded);
    }

    for (const examDate of Array.from(importedDates)) {
      const day = days.find(d => d.date === examDate);
      if (!day) continue;

      for (const sessionKey of ['morning', 'mid', 'afternoon'] as SessionKey[]) {
        const total =
          sessionTotals.get(JSON.stringify([examDate, sessionKey])) ?? 0;

        await updateSession(day.id, sessionKey, {
          enabled: total > 0,
          needed: total,
        });
      }

      const extraEntries = Array.from(sessionTotals.entries()).filter(
        ([key]) => {
          const [entryDate, entrySession] = JSON.parse(key) as string[];
          return entryDate === examDate && entrySession.startsWith('extra_');
        }
      );

      for (const [key, total] of extraEntries) {
        const [, sessionKey] = JSON.parse(key) as string[];
        const sessionRows = rowsBySession.get(key) ?? [];
        const startTime = String(sessionRows[0]?.start_time ?? '').slice(0, 5);
        const endMinutes = Math.max(
          ...sessionRows.map(room =>
            timeToMinutes(room.start_time) +
            Math.ceil(Math.max(Number(room.duration_minutes) || 0, 60) * 1.25)
          )
        );
        const endTime = minutesToTime(endMinutes);

        const { error: extraError } = await supabase.from('shift_slots').upsert(
          {
            exam_day_id: day.id,
            session_key: sessionKey,
            needed: total,
            published: false,
            start_time: startTime,
            end_time: endTime,
            display_label: `Extra session – ${startTime}`,
          },
          { onConflict: 'exam_day_id,session_key' }
        );

        if (extraError) throw new Error(extraError.message);
      }
    }

    await loadDays();

    setStatus('Session requirements calculated.');
  } catch (error) {
    setStatus(
      error instanceof Error
        ? error.message
        : 'Calculation failed'
    );
  }
}

  async function removeDay(id: string) {
    try {
      setStatus('Removing...');
      const { error } = await supabase.from('exam_days').delete().eq('id', id);

      if (error) {
        setStatus(error.message);
        return;
      }

      setDays(prev => prev.filter(day => day.id !== id));
      setStatus('Removed.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Remove failed');
    }
  }

  if (!currentSeason) {
    return <div style={page}>No season selected.</div>;
  }

  return (
    <div className={helpOpen ? styles.withGuide : undefined}>
    <div style={page}>
      <header style={hero} id="setup-top">
        <div style={{ ...row, justifyContent: 'space-between' }}>
          <h1 style={{ margin: 0, fontSize: 30 }}>Shift Setup</h1>
          <div style={row}>
            <strong>{currentSeason.name}</strong>
            <ShiftSetupHelp open={helpOpen} setOpen={setHelpOpen} />
          </div>
        </div>
        <nav aria-label="Shift setup steps" style={{ ...row, marginTop: 18 }}>
          {steps.map(([id, label], index) => (
            <a key={id} href={'#' + id} style={{ color: 'white', background: '#ffffff20', borderRadius: 8, padding: '8px 11px', textDecoration: 'none', fontWeight: 600 }}>
              {index + 1}. {label}
            </a>
          ))}
        </nav>
      </header>

      {(loading || status) && (
        <div role="status" style={{ ...statusStyle(status), position: 'sticky', top: 8, zIndex: 2, marginBottom: 12 }}>
          {loading ? 'Loading…' : status}
        </div>
      )}

      <Step number={1} title="Add exam dates">
        <p style={hint}>Add a single day, a working week or a date range. If your dates are already listed, you can <a href="#review">go straight to review</a>.</p>
        <div style={setupGrid}>
          <div style={datePanel}>
            <h3 style={panelTitle}>Add a day or week</h3>

            <div style={row}>
              <input
                type="date"
                aria-label="Day or date within the week"
                value={singleDate}
                onChange={e => setSingleDate(e.target.value)}
                style={input}
              />

              <button onClick={addDay} style={secondaryButton}>
                Add day
              </button>

              <button onClick={addWeek} style={secondaryButton}>
                Add week
              </button>
            </div>
          </div>

          <div style={datePanel}>
            <h3 style={panelTitle}>Add a date range</h3>

            <div style={row}>
              <input
                type="date"
                aria-label="First date"
                value={fromDate}
                onChange={e => setFromDate(e.target.value)}
                style={input}
              />

              <span>to</span>

              <input
                type="date"
                aria-label="Last date"
                value={toDate}
                onChange={e => setToDate(e.target.value)}
                style={input}
              />

              <label style={checkboxLabel}>
                <input
                  type="checkbox"
                  checked={skipWeekends}
                  onChange={e => setSkipWeekends(e.target.checked)}
                />
                Skip weekends
              </label>

              <button onClick={addRange} style={secondaryButton}>
                Add days
              </button>
            </div>
          </div>
        </div>
      </Step>

      <Step number={2} title="Upload room requirements">
        <p style={hint}>
          In Bromcom, go to <strong>Modules → Reports → Examinations → Timetable by Room</strong>.
          Export the report as a CSV and upload it here.
          This replaces any previous room timetable for this season. If you’re entering numbers manually, skip to Step 4.
        </p>
        {identifiedRooms.length > 0 && (
          <p style={hint}>The current timetable includes <strong>{identifiedRooms.length} {identifiedRooms.length === 1 ? 'room' : 'rooms'}</strong>.</p>
        )}
        <input
          type="file"
          aria-label="Room requirements CSV"
          style={{ maxWidth: '100%' }}
          accept=".csv,text/csv"
          onChange={uploadRoomRequirements}
          disabled={uploadingRooms}
        />

        {pendingRoomUpload && (
          <div
            style={{
              marginTop: 16,
              padding: 16,
              borderRadius: 12,
              border: '2px solid #c4b5fd',
              background: '#f5f3ff',
            }}
          >
            <strong style={{ color: '#4c1d95' }}>
              Alternative start {pendingRoomUpload.alternativeStarts.length === 1 ? 'time' : 'times'} found
            </strong>
            <p style={{ margin: '8px 0 12px', color: '#374151' }}>
              The timetable includes {pendingRoomUpload.alternativeStarts.join(', ')}.
              Would you like to create {pendingRoomUpload.alternativeStarts.length === 1 ? 'an additional session' : 'additional sessions'}?
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                onClick={() =>
                  saveRoomRequirementRows(
                    pendingRoomUpload.headers,
                    pendingRoomUpload.rows,
                    new Set(pendingRoomUpload.alternativeStarts)
                  )
                }
                style={primaryButton}
                disabled={uploadingRooms}
              >
                Yes, create extra {pendingRoomUpload.alternativeStarts.length === 1 ? 'session' : 'sessions'}
              </button>
              <button
                onClick={() =>
                  saveRoomRequirementRows(
                    pendingRoomUpload.headers,
                    pendingRoomUpload.rows,
                    new Set()
                  )
                }
                style={secondaryButton}
                disabled={uploadingRooms}
              >
                No, keep standard sessions
              </button>
              <button
                onClick={() => {
                  setPendingRoomUpload(null);
                  setStatus('Upload cancelled.');
                }}
                style={secondaryButton}
                disabled={uploadingRooms}
              >
                Cancel upload
              </button>
            </div>
          </div>
        )}
      </Step>

      <Step number={3} title="Check staffing rules and calculate">
        <h3 style={panelTitle}>Season defaults</h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 14,
            marginBottom: 16,
          }}
        >
          <label style={{ display: 'grid', gap: 6 }}>
            <strong>Candidates per invigilator</strong>
            <input
              type="number"
              min={1}
              step={1}
              value={staffingRules.candidatesPerInvigilator}
              onChange={event =>
                updateStaffingRule('candidatesPerInvigilator', event.target.value)
              }
              style={input}
            />
          </label>

          <label style={{ display: 'grid', gap: 6 }}>
            <strong>Additional invigilators per room</strong>
            <input
              type="number"
              min={0}
              step={1}
              value={staffingRules.additionalInvigilatorsPerRoom}
              onChange={event =>
                updateStaffingRule(
                  'additionalInvigilatorsPerRoom',
                  event.target.value
                )
              }
              style={input}
            />
          </label>

          <label style={{ display: 'grid', gap: 6 }}>
            <strong>Minimum invigilators per room</strong>
            <input
              type="number"
              min={1}
              step={1}
              value={staffingRules.minimumInvigilatorsPerRoom}
              onChange={event =>
                updateStaffingRule(
                  'minimumInvigilatorsPerRoom',
                  event.target.value
                )
              }
              style={input}
            />
          </label>

          <label
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              alignSelf: 'end',
              padding: '10px 0',
            }}
          >
            <input
              type="checkbox"
              checked={staffingRules.singleCandidateNeedsOne}
              onChange={event =>
                setStaffingRules(current => ({
                  ...current,
                  singleCandidateNeedsOne: event.target.checked,
                }))
              }
            />
            <strong>If there is only 1 student, use 1 invigilator</strong>
          </label>
        </div>

        <p style={{ color: '#4b5563', marginTop: 0 }}>
          Example: a room with 61 candidates needs{' '}
          <strong>{calculateInvigilatorsNeeded(61, staffingRules)}</strong>{' '}
          invigilators with the current rules.
        </p>

        <button
          onClick={saveStaffingRules}
          style={primaryButton}
          disabled={savingRules}
        >
          {savingRules ? 'Saving...' : 'Save staffing rules'}
        </button>
        <details style={{ margin: '20px 0', borderBlock: '1px solid #e5e7eb', padding: '16px 0' }}>
          <summary style={{ color: '#4c1d95', cursor: 'pointer', fontWeight: 700 }}>
            Rules by room ({identifiedRooms.filter(name => roomStaffingRules[name]).length} custom)
          </summary>
          <p style={{ color: '#4b5563' }}>Only change rooms that need different staffing from the season defaults.</p>
          {identifiedRooms.length === 0 ? (
            <div
              style={{
                background: '#f9fafb',
                border: '1px dashed #d1d5db',
                borderRadius: 12,
                padding: 16,
                color: '#6b7280',
              }}
            >
              Upload a room requirements CSV to identify rooms.
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gap: 12 }}>
                {identifiedRooms.map(roomName => {
                  const override = roomStaffingRules[roomName];
                  const displayedRules = override ?? staffingRules;

                  return (
                    <div
                      key={roomName}
                      style={{
                        border: '1px solid #e5e7eb',
                        borderRadius: 12,
                        padding: 14,
                        background: override ? '#faf5ff' : '#f9fafb',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 12,
                          flexWrap: 'wrap',
                        }}
                      >
                        <strong style={{ color: '#4c1d95', fontSize: 17 }}>
                          {roomName}
                        </strong>
                        <label style={checkboxLabel}>
                          <input
                            type="checkbox"
                            checked={override !== null && override !== undefined}
                            onChange={event =>
                              setRoomOverride(roomName, event.target.checked)
                            }
                          />
                          Use custom rules
                        </label>
                      </div>

                      {override && <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns:
                            'repeat(auto-fit, minmax(190px, 1fr))',
                          gap: 10,
                          marginTop: 12,
                        }}
                      >
                        <label style={{ display: 'grid', gap: 5 }}>
                          <span>Candidates per invigilator</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            disabled={!override}
                            value={displayedRules.candidatesPerInvigilator}
                            onChange={event =>
                              updateRoomStaffingRule(
                                roomName,
                                'candidatesPerInvigilator',
                                event.target.value
                              )
                            }
                            style={input}
                          />
                        </label>
                        <label style={{ display: 'grid', gap: 5 }}>
                          <span>Additional per room</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            disabled={!override}
                            value={displayedRules.additionalInvigilatorsPerRoom}
                            onChange={event =>
                              updateRoomStaffingRule(
                                roomName,
                                'additionalInvigilatorsPerRoom',
                                event.target.value
                              )
                            }
                            style={input}
                          />
                        </label>
                        <label style={{ display: 'grid', gap: 5 }}>
                          <span>Minimum per room</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            disabled={!override}
                            value={displayedRules.minimumInvigilatorsPerRoom}
                            onChange={event =>
                              updateRoomStaffingRule(
                                roomName,
                                'minimumInvigilatorsPerRoom',
                                event.target.value
                              )
                            }
                            style={input}
                          />
                        </label>
                        <label
                          style={{
                            display: 'flex',
                            gap: 8,
                            alignItems: 'center',
                            alignSelf: 'end',
                            padding: '10px 0',
                          }}
                        >
                          <input
                            type="checkbox"
                            disabled={!override}
                            checked={displayedRules.singleCandidateNeedsOne}
                            onChange={event =>
                              setRoomStaffingRules(current => ({
                                ...current,
                                [roomName]: {
                                  ...(current[roomName] ?? staffingRules),
                                  singleCandidateNeedsOne: event.target.checked,
                                },
                              }))
                            }
                          />
                          <span>1 student needs only 1 invigilator</span>
                        </label>
                      </div>}
                      {!override && (
                        <div style={{ color: '#6b7280', marginTop: 8, fontSize: 13 }}>
                          Using season defaults
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                onClick={saveRoomStaffingRules}
                style={{ ...primaryButton, marginTop: 16 }}
                disabled={savingRoomRules}
              >
                {savingRoomRules ? 'Saving...' : 'Save room rules'}
              </button>
            </>
          )}
        </details>
        <p style={hint}>Save any rule changes first. Calculating replaces the session numbers for matching exam dates only. It won’t add missing dates.</p>
        <button
          onClick={calculateRoomRequirements}
          style={primaryButton}
          disabled={uploadingRooms || !!pendingRoomUpload || !days.length || loading}
        >
          Calculate session requirements
        </button>
      </Step>

      <Step number={4} title={`Review shifts (${days.length} exam ${days.length === 1 ? 'day' : 'days'})`}>
        <div style={{ ...row, justifyContent: 'space-between', marginBottom: 16 }}>
          <p style={{ ...hint, margin: 0, flex: '1 1 340px' }}>Review the sessions and staffing numbers calculated in Step 3. If you’re creating a manual timetable, tick each session that’s running and add the number of invigilators required in the <strong>Needed</strong> box. Changes save automatically.</p>
          <button onClick={publishAllShifts} style={primaryButton}>
            Publish all shifts
          </button>
        </div>
        <div style={{ display: 'grid', gap: 18 }}>
          {days.length === 0 && !loading ? (
            <div style={emptyCard}>No exam days added yet.</div>
          ) : (
            days.map(day => (
              <div key={day.id} style={dayCard}>
                <div style={dayHeader}>
                  <div>
                    <h2 style={dayTitle}>{day.label}</h2>
                    <p style={dayDate}>{day.date}</p>
                  </div>

                  <button onClick={() => removeDay(day.id)} style={dangerButton}>
                    Remove
                  </button>
                </div>

                <div style={sessionGrid}>
                  {(['morning', 'mid', 'afternoon'] as SessionKey[]).map(s => {
                    const isIncomplete =
                      day.sessions[s].enabled && day.sessions[s].needed < 1;

                    return (
                      <div
                        key={s}
                        style={{
                          ...sessionCard,
                          opacity: day.sessions[s].enabled ? 1 : 0.55,
                          border: isIncomplete
                            ? '2px solid #fca5a5'
                            : '1px solid #e5e7eb',
                        }}
                      >
                        <label style={sessionTopLine}>
                          <input
                            type="checkbox"
                            checked={day.sessions[s].enabled}
                            onChange={e =>
                              updateSession(day.id, s, {
                                enabled: e.target.checked,
                                needed: e.target.checked
                                  ? day.sessions[s].needed
                                  : 0,
                              })
                            }
                          />
                          <span style={sessionName}>{sessionLabel(s)}</span>
                        </label>

                        <label style={neededLine}>
                          <span>Needed</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="Enter number"
                            value={
                              day.sessions[s].needed === 0
                                ? ''
                                : String(day.sessions[s].needed)
                            }
                            onChange={e =>
                              handleNeededChange(day.id, s, e.target.value)
                            }
                            style={numberInput}
                            disabled={!day.sessions[s].enabled}
                          />
                        </label>

                        {isIncomplete && (
                          <div style={warningText}>Enter a number before publishing</div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {extraShiftSlots.some(slot => slot.examDayId === day.id) && (
                  <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
                    <strong style={{ color: '#4c1d95' }}>Additional sessions</strong>
                    {extraShiftSlots
                      .filter(slot => slot.examDayId === day.id)
                      .sort((a, b) => a.startTime.localeCompare(b.startTime))
                      .map(slot => (
                        <div
                          key={slot.id}
                          style={{
                            ...sessionCard,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 12,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div>
                            <strong>{slot.label}</strong>
                            <div style={{ color: '#6b7280', marginTop: 4 }}>
                              {slot.startTime}–{slot.endTime}
                            </div>
                          </div>
                          <label style={neededLine}>
                            <span>Needed</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={slot.needed === 0 ? '' : String(slot.needed)}
                              onChange={event =>
                                changeExtraNeeded(slot.id, event.target.value)
                              }
                              onBlur={() => saveExtraNeeded(slot.id)}
                              onKeyDown={event => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                              }}
                              style={numberInput}
                            />
                          </label>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        <p style={{ ...hint, margin: '16px 0 0' }}><strong>Don’t forget:</strong> Clicking <strong>Calculate session requirements</strong> again will overwrite any manual changes you’ve made to invigilator numbers for dates in the report.</p>
      </Step>

      <Step number={5} title="Assign privately or publish">
        <p style={hint}><strong>Assign shifts privately</strong> takes you to the Assign page, where you can choose staff. This does not publish any shifts for invigilators to see or apply for. <strong>Publish all shifts</strong> lets invigilators see and apply for available shifts across the selected season.</p>
        <div style={row}>
          <button onClick={publishAllShifts} style={primaryButton}>
            Publish all shifts
          </button>

          <button
            onClick={openPrivateAssignments}
            style={secondaryButton}
          >
            Assign shifts privately
          </button>
        </div>
        <div style={{ ...row, justifyContent: 'space-between', marginTop: 16, color: '#4b5563', fontSize: 14 }}>
          <span>Last published: {formatDateTime(lastPublishedAt)}</span>
          <a href="#setup-top">Back to top ↑</a>
        </div>
      </Step>
    </div>
    </div>
  );
}

const steps = [
  ['dates', 'Dates'], ['rooms', 'Room file'], ['staffing', 'Staffing'],
  ['review', 'Review shifts'], ['publish', 'Publish'],
] as const;

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section tabIndex={-1} id={steps[number - 1][0]} style={{ ...panel, scrollMarginTop: 68, marginBottom: 18 }}>
      <h2 style={{ ...row, margin: '0 0 14px', color: '#4c1d95', fontSize: 21, flexWrap: 'nowrap' }}>
        <span style={{ background: '#ede9fe', borderRadius: '50%', minWidth: 32, lineHeight: '32px', textAlign: 'center', fontSize: 16 }}>{number}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

const hint: React.CSSProperties = { color: '#4b5563', lineHeight: 1.5, margin: '0 0 16px' };
const datePanel: React.CSSProperties = { background: '#f8f7fc', padding: 14, borderRadius: 10 };

const page: React.CSSProperties = {
  padding: '24px clamp(8px, 3vw, 24px)',
  maxWidth: 1150,
  margin: '0 auto',
};

const hero: React.CSSProperties = {
  background: 'linear-gradient(135deg, #4c1d95, #6d28d9)',
  color: 'white',
  borderRadius: 16,
  padding: 28,
  marginBottom: 24,
  boxShadow: '0 8px 20px rgba(0,0,0,0.12)',
};

const setupGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
  gap: 16,
};

const panel: React.CSSProperties = {
  background: 'white',
  border: '1px solid #e5e7eb',
  borderRadius: 16,
  padding: 20,
  boxShadow: '0 4px 14px rgba(0,0,0,0.06)',
};

const panelTitle: React.CSSProperties = {
  marginTop: 0,
  marginBottom: 14,
  color: '#4c1d95',
  fontSize: 17,
};

const row: React.CSSProperties = {
  display: 'flex',
  gap: 10,
  alignItems: 'center',
  flexWrap: 'wrap',
};

const input: React.CSSProperties = {
  maxWidth: '100%',
  boxSizing: 'border-box',
  padding: '9px 10px',
  borderRadius: 8,
  border: '1px solid #d1d5db',
};

const checkboxLabel: React.CSSProperties = {
  display: 'flex',
  gap: 6,
  alignItems: 'center',
};

const primaryButton: React.CSSProperties = {
  background: '#4c1d95',
  color: 'white',
  border: 'none',
  padding: '10px 14px',
  borderRadius: 10,
  cursor: 'pointer',
  fontWeight: 700,
};

const secondaryButton: React.CSSProperties = {
  background: '#f5f3ff',
  color: '#4c1d95',
  border: '1px solid #ddd6fe',
  padding: '9px 12px',
  borderRadius: 10,
  cursor: 'pointer',
  fontWeight: 700,
};

const dangerButton: React.CSSProperties = {
  background: '#fee2e2',
  color: '#991b1b',
  border: '1px solid #fecaca',
  padding: '8px 10px',
  borderRadius: 10,
  cursor: 'pointer',
  fontWeight: 700,
};

const emptyCard: React.CSSProperties = {
  background: 'white',
  border: '1px solid #e5e7eb',
  borderRadius: 14,
  padding: 24,
  color: '#555',
  boxShadow: '0 4px 12px rgba(0,0,0,0.05)',
};

const dayCard: React.CSSProperties = {
  background: 'white',
  border: '1px solid #e5e7eb',
  borderRadius: 16,
  padding: 20,
  boxShadow: '0 4px 14px rgba(0,0,0,0.06)',
};

const dayHeader: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: 12,
  alignItems: 'flex-start',
  marginBottom: 16,
};

const dayTitle: React.CSSProperties = {
  margin: 0,
  color: '#4c1d95',
  fontSize: 22,
};

const dayDate: React.CSSProperties = {
  margin: '4px 0 0 0',
  color: '#6b7280',
};

const sessionGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: 12,
};

const sessionCard: React.CSSProperties = {
  background: '#fafafa',
  borderRadius: 12,
  padding: 14,
};

const sessionTopLine: React.CSSProperties = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  marginBottom: 12,
};

const sessionName: React.CSSProperties = {
  fontWeight: 800,
  color: '#4c1d95',
};

const neededLine: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 10,
  color: '#374151',
};

const numberInput: React.CSSProperties = {
  width: 110,
  padding: '7px 8px',
  border: '1px solid #d1d5db',
  borderRadius: 8,
  textAlign: 'center',
  fontWeight: 700,
};

const warningText: React.CSSProperties = {
  marginTop: 8,
  color: '#991b1b',
  fontSize: 12,
  fontWeight: 700,
};

function statusStyle(status: string): React.CSSProperties {
  const isError =
    status.toLowerCase().includes('failed') ||
    status.toLowerCase().includes('error');

  return {
    color: isError ? '#991b1b' : '#4c1d95',
    fontWeight: 700,
    background: isError ? '#fee2e2' : '#f5f3ff',
    border: isError ? '1px solid #fecaca' : '1px solid #ddd6fe',
    borderRadius: 10,
    padding: '9px 12px',
    minHeight: 20,
  };
}

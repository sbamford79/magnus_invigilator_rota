import { useEffect, useRef } from 'react';
import styles from './help.module.css';

const guide = [
  {
    id: 'dates', title: 'Add exam dates',
    content: <>
      <p>Check the season at the top of the page. If the dates are already in <b>Review shifts</b>, you don’t need to add them again.</p>
      <p>Choose a date by selecting it in the calendar. Click <b>Add day</b> or <b>Add week</b> (Monday to Friday). For a longer period, enter the first and last dates, check <b>Skip weekends</b> (if required) and select <b>Add days</b>.</p>
      <p>Entering staffing numbers yourself? Go straight to step 4.</p>
    </>,
  },
  {
    id: 'rooms', title: 'Upload room requirements',
    content: <>
      <p>In Bromcom, go to <b>Modules → Reports → Examinations → Timetable by Room</b>.</p>
      <p>Check the report covers the whole exam season, then export it as a CSV. Back in Shift Setup, choose that file to upload it. This replaces any previous room timetable for the selected season.</p>
      <p>If any room has a start time from 9:30am up to but not including 11am, you will be asked to create an extra session. Choose <b>Yes</b> if you need a separate invigilator shift for that start time. Otherwise, choose <b>No, keep standard sessions</b>.</p>
      <p><b>Replacing a timetable?</b> Run <b>Calculate session requirements</b> again in step 3. For dates in the new report, rooms no longer in use stop contributing to the staffing total.</p>
      <p><b>Unchanged sessions keep their existing staff.</b> Uploading a new timetable and recalculating will not remove invigilators from those sessions.</p>
      <p><b>If, in the new report, no rooms need cover for a standard session</b> (for example, because the session has been removed from the timetable), recalculating removes that shift from the rota. Anyone assigned to it will disappear from the rota for that session.</p>
      <p><b>If the session still runs but needs fewer staff,</b> review the <b>Assign</b> page and remove any surplus invigilators manually.</p>
    </>,
  },
  {
    id: 'staffing', title: 'Calculate staffing',
    content: <>
      <p>Check the number of candidates per invigilator, extra staff per room, minimum cover and the single-student option. Select <b>Save staffing rules</b> if you make changes.</p>
      <p>For an exception, expand <b>Rules by room</b>, tick <b>Use custom rules</b> for that room, adjust the numbers and select <b>Save room rules</b>.</p>
      <p>Ensure all exam dates have been added in <b>Step 1</b> before selecting <b>Calculate session requirements</b>. Recalculating will overwrite any staffing numbers you have entered manually for dates in the report. (Manual editing takes place in <b>Step 4</b>.)</p>
    </>,
  },
  {
    id: 'review', title: 'Review shifts',
    content: <>
      <p>If you uploaded the report and selected <b>Calculate session requirements</b> in step 3, review the sessions ticked automatically for each day. Check any additional sessions listed below them too.</p>
      <p>If you’re creating a manual timetable, tick each session that’s running and add the number of invigilators required in the <b>Needed</b> box.</p>
      <p>Check the staffing numbers for each session. Click outside the number box to finish editing.</p>
      <p>Before publishing, ensure every ticked session has at least one invigilator entered in the <b>Needed</b> box. Any incomplete sessions will be highlighted in red.</p>
      <p><b>Don’t forget:</b> Clicking <b>Calculate session requirements</b> again will overwrite any manual changes you’ve made to invigilator numbers for dates in the report.</p>
    </>,
  },
  {
    id: 'publish', title: 'Assign privately or publish',
    content: <>
      <p><b>Assign shifts privately</b> takes you to the <b>Assign</b> page, where you can choose staff. This does not publish any shifts for invigilators to see or apply for.</p>
      <p><b>After re-uploading a room timetable or adding shifts manually,</b> review the shifts and click <b>Publish all shifts</b> to let invigilators see and apply for new shifts. Saving alone does not make new shifts visible.</p>
      <p>Both <b>Publish all shifts</b> buttons cover the whole selected season. Use either the button in step 4 or the one in step 5 and wait for “All shifts published.”</p>
      <p>To tell staff which shifts they’ve been given, go to <b>Assign</b> and select <b>Publish assignments</b>.</p>
    </>,
  },
];

export default function ShiftSetupHelp({ open, setOpen }: {
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = panel.current!;
    if (!open) return;
    const narrow = window.matchMedia('(max-width: 960px)');
    function show() {
      dialog.close();
      if (narrow.matches) dialog.showModal();
      else dialog.show();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    show();
    narrow.addEventListener('change', show);
    document.addEventListener('keydown', escape);
    return () => {
      narrow.removeEventListener('change', show);
      document.removeEventListener('keydown', escape);
      dialog.close();
    };
  }, [open, setOpen]);

  return <>
    <button ref={trigger} className={styles.trigger} aria-label="Shift Setup help"
      title="Shift Setup help" aria-controls="setup-guide" aria-expanded={open}
      onClick={() => setOpen(!open)}>?</button>
    <dialog ref={panel} id="setup-guide" aria-labelledby="guide-title" className={styles.guide}
      onCancel={() => setOpen(false)}>
      <div className={styles.heading}>
        <div><small>ADMIN GUIDE</small><h2 id="guide-title">Shift Setup</h2></div>
        <button aria-label="Close guide" onClick={() => { setOpen(false); trigger.current?.focus(); }}>×</button>
      </div>
      <div className={styles.body}>
        <p>Choose a step for instructions. Use the link inside it to jump to that part of the page.</p>
        {guide.map(({ id, title, content }, index) => (
          <details key={id} open={index === 0}>
            <summary><span>{index + 1}</span>{title}</summary>
            {content}
            <button className={styles.jump} onClick={() => {
              if (panel.current?.matches(':modal')) {
                panel.current.close();
                setOpen(false);
              }
              const section = document.getElementById(id);
              section?.focus({ preventScroll: true });
              section?.scrollIntoView({ block: 'start' });
            }}>Go to step {index + 1} →</button>
          </details>
        ))}
      </div>
    </dialog>
  </>;
}

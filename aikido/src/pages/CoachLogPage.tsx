import { useCallback, useEffect, useMemo, useState } from "react";
import "../components/CoachLog/CoachLog.css";
import GroupList from "../components/CoachLog/GroupList";
import CalendarGrid from "../components/CoachLog/CalendarGrid";
import MembersEditor from "../components/CoachLog/MembersEditor";
import MonthPicker from "../components/CoachLog/MonthPicker";

const API_HOST =
  (import.meta.env.VITE_API_URL as string) || "http://217.114.8.105:5000";

/* -------- types -------- */
export type Group = {
  id: number | string;
  name: string;
  ageGroup?: string | null;
};
export type Member = {
  id: number | string;
  name: string;
  avatar?: string | null;
};
export type Attendance = {
  id: number | string;
  userId: number | string;
  groupId: number | string;
  visitDate: string; // YYYY-MM-DD
};
type AnyRec = Record<string, any>;

/* -------- utils -------- */
const yyyyMm = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const toISODateOnly = (s: string) => (s ? String(s).substring(0, 10) : "");

/** логирующий fetch */
async function logFetchJSON(url: string, init?: RequestInit, label?: string) {
  const id = `${label ?? "REQ"} ${init?.method ?? "GET"} ${url}`;
  console.groupCollapsed(id);
  if (init?.method && init.method !== "GET") {
    let body: unknown = undefined;
    if (init.body instanceof FormData) {
      const obj: AnyRec = {};
      init.body.forEach((v, k) => (obj[k] = v));
      body = obj;
    } else if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    console.log("→ options:", { ...init, body });
  } else {
    console.log("→ options:", init ?? {});
  }
  const res = await fetch(url, init);
  const ct = res.headers.get("content-type") || "";
  let data: unknown = null;
  try {
    data = ct.includes("application/json")
      ? await res.json()
      : await res.text();
  } catch {}
  console.log("← status:", res.status, res.statusText);
  console.log("← data:", data);
  console.groupEnd();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return data;
}

/* ====================================================== */

export default function CoachLogPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<
    string | number | null
  >(null);
  const [isLoading, setLoading] = useState<boolean>(false);

  const [month, setMonth] = useState<string>(yyyyMm());
  const [members, setMembers] = useState<Member[]>([]);
  const [calendarDays, setCalendarDays] = useState<string[]>([]); // дни, показанные в сетке
  const [activeDays, setActiveDays] = useState<Set<string>>(new Set()); // такие же, чтобы ограничивать клики
  const [attendances, setAttendances] = useState<Attendance[]>([]);

  const groupId = selectedGroupId ?? undefined;

  /* -------- groups -------- */
  // const loadGroups = useCallback(async () => {
  //     try {
  //         const raw = (await logFetchJSON(`${API_HOST}/api/group/get/list`, undefined, "GROUPS")) as any[];
  //         const list: Group[] = (raw ?? []).map((g) => ({
  //             id: g?.id ?? g?.Id,
  //             name: g?.name ?? g?.Name ?? "",
  //             ageGroup: g?.ageGroup ?? g?.AgeGroup ?? null,
  //         }));
  //         setGroups(list);
  //         setSelectedGroupId((prev) => (prev ?? list[0]?.id ?? null));
  //     } catch (e) {
  //         console.error("loadGroups:", e);
  //         setGroups([]);
  //     }
  // }, []);
  const loadGroups = useCallback(async () => {
    // Тестовые группы
    const raw = [
      { id: 1, name: "Группа A", ageGroup: "Дети" },
      { id: 2, name: "Группа B", ageGroup: "Взрослые" },
    ];

    const list: Group[] = raw.map((g) => ({
      id: g.id,
      name: g.name,
      ageGroup: g.ageGroup,
    }));
    setGroups(list);
    setSelectedGroupId(list[0]?.id ?? null);
  }, []);

  /* -------- helpers to normalize dynamic payloads -------- */
  const firstDefined = (...vals: any[]) =>
    vals.find((v) => v !== undefined && v !== null);

  const pickArray = (obj: AnyRec, names: string[]): any[] => {
    for (const n of names) {
      const v = n
        .split(".")
        .reduce<any>((acc, key) => (acc ? acc[key] : undefined), obj);
      if (Array.isArray(v)) return v;
    }
    return [];
  };

  const pickObject = (obj: AnyRec, names: string[]): AnyRec => {
    for (const n of names) {
      const v = n
        .split(".")
        .reduce<any>((acc, key) => (acc ? acc[key] : undefined), obj);
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    }
    return {};
  };

  const normalizeMembers = (payload: AnyRec): Member[] => {
    const membersRaw = pickArray(payload, [
      "members",
      "users",
      "groupMembers",
      "students",
      "rows",
      "data.members",
      "data.users",
      "data.rows",
      "membersWithAttendance",
      "usersWithAttendance",
    ]);
    console.log("[CoachLog] Raw members:", membersRaw);

    return membersRaw
      .map((u) => {
        const base = firstDefined(u?.user, u?.member, u?.student, u) as AnyRec;
        const id = firstDefined(
          base?.id,
          base?.userId,
          base?.Id,
          u?.userId,
          u?.memberId
        );
        const name = firstDefined(
          base?.name,
          base?.fullName,
          base?.fio,
          u?.name,
          ""
        ) as string;
        const photo = firstDefined(base?.photo, base?.avatar, "") as string;
        return {
          id,
          name,
          avatar: photo
            ? `data:image/jpeg;base64,${photo}`
            : "/src/assets/default-avatar.svg",
        };
      })
      .filter((m) => m.id !== undefined);
  };

  const normalizeAttendances = (
    payload: AnyRec,
    membersRaw: any[],
    gid: string | number
  ): Attendance[] => {
    const attRawTop = pickArray(payload, [
      "attendances",
      "attendanceList",
      "visits",
      "userAttendances",
      "data.attendances",
    ]);

    const fromTop = attRawTop
      .map((a) => ({
        id: firstDefined(a?.id, a?.attendanceId),
        userId: firstDefined(a?.userId, a?.UserId, a?.memberId),
        groupId: firstDefined(a?.groupId, gid),
        visitDate: toISODateOnly(
          String(firstDefined(a?.visitDate, a?.date, ""))
        ),
      }))
      .filter((x) => x.id != null && x.userId != null && x.visitDate);

    if (fromTop.length) return fromTop;

    const out: Attendance[] = [];
    for (const u of membersRaw) {
      const base = firstDefined(u?.user, u?.member, u?.student, u) as AnyRec;
      const uid = firstDefined(base?.id, base?.userId, base?.Id);
      const arr = firstDefined(u?.attendance, u?.attendances, []) as any[];
      for (const a of arr) {
        const date = toISODateOnly(
          String(firstDefined(a?.visitDate, a?.date, a))
        );
        if (!date) continue;
        out.push({
          id: firstDefined(a?.id, a?.attendanceId, `${uid}-${date}`),
          userId: uid,
          groupId: gid,
          visitDate: date,
        });
      }
    }
    return out;
  };

  /** Построить список дат месяца по расписанию (ключи — дни недели) */
  const datesByWeeklySchedule = (
    yyyy_mm: string,
    schedule: Record<string, string>
  ): string[] => {
    if (!schedule || !Object.keys(schedule).length) return [];
    const map: Record<string, number> = {
      вс: 0,
      пн: 1,
      вт: 2,
      ср: 3,
      чт: 4,
      пт: 5,
      сб: 6,
      воскресенье: 0,
      понедельник: 1,
      вторник: 2,
      среда: 3,
      четверг: 4,
      пятница: 5,
      суббота: 6,
      sun: 0,
      mon: 1,
      tue: 2,
      wed: 3,
      thu: 4,
      fri: 5,
      sat: 6,
    };

    const [y, m] = yyyy_mm.split("-").map((n) => parseInt(n, 10));
    const last = new Date(y, m, 0).getDate();

    const wanted = new Set<number>();
    for (const k of Object.keys(schedule)) {
      const idx = map[k.trim().toLowerCase()];
      if (idx !== undefined) wanted.add(idx);
    }
    if (!wanted.size) return [];

    const out: string[] = [];
    for (let d = 1; d <= last; d++) {
      const js = new Date(y, m - 1, d).getDay(); // 0..6
      if (wanted.has(js)) {
        out.push(
          `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
        );
      }
    }
    return out;
  };

  /** Нормализовать массив дат (строки / объекты с полем date/visitDate/lessonDate) */
  const normalizeDateList = (arr: any[]): string[] =>
    (arr ?? [])
      .map((v) =>
        toISODateOnly(
          String(firstDefined(v?.date, v?.visitDate, v?.lessonDate, v))
        )
      )
      .filter(Boolean);

  /* -------- coachlog -------- */
  const loadCoachLog = useCallback(
    async (gid: string | number | null, m: string) => {
      if (!gid) return;
      setLoading(true);
      try {
        // const payload = (await logFetchJSON(
        //   `${API_HOST}/api/coachlog/get/data/${gid}?month=${encodeURIComponent(
        //     m
        //   )}`,
        //   undefined,
        //   "COACHLOG"
        // )) as AnyRec;
        const payload = {
          members: [
            { id: 101, name: "Иван Иванов", avatar: "base64..." },
            { id: 102, name: "Анна Петрова", avatar: "base64..." },
            { id: 103, name: "Анна Петрова", avatar: "base64..." },
          ],
        };

        // участники
        const membersRaw = pickArray(payload, [
          "members",
          "users",
          "groupMembers",
          "students",
          "rows",
          "data.members",
          "data.users",
          "data.rows",
          "membersWithAttendance",
          "usersWithAttendance",
        ]);
        const mList = normalizeMembers(payload);
        console.log("[CoachLog] Mapped members:", mList);
        setMembers(mList);

        // посещения
        const attList = normalizeAttendances(payload, membersRaw, gid!);
        console.log("[CoachLog] Attendances:", attList);
        setAttendances(attList);
        const attDates = attList.map((a) => a.visitDate);

        // ----- РАСПИСАНИЕ -----
        // 1) постоянное расписание по дням недели
        const scheduleObj = pickObject(payload, [
          "schedule",
          "group.schedule",
          "data.schedule",
        ]);
        const weeklyDates = datesByWeeklySchedule(m, scheduleObj);

        // 2) дополнительные и минорные даты
        const extraDates = normalizeDateList(
          pickArray(payload, [
            "extraDates",
            "extra",
            "extraDays",
            "data.extraDates",
          ])
        );
        const minorDates = new Set(
          normalizeDateList(
            pickArray(payload, ["minorDates", "minor", "data.minorDates"])
          )
        );

        // 3) объединяем: weekly + extra + (все даты, где уже есть посещения)
        const union = new Set<string>([
          ...weeklyDates,
          ...extraDates,
          ...attDates,
        ]);
        // 4) вычитаем minor
        for (const d of minorDates) union.delete(d);

        // если по каким-то причинам пусто — хотя бы даты посещений
        const finalDays = Array.from(
          union.size ? union : new Set(attDates)
        ).sort();

        console.log("[CoachLog] Weekly dates:", weeklyDates);
        console.log("[CoachLog] Extra dates:", extraDates);
        console.log("[CoachLog] Minor dates:", Array.from(minorDates));
        console.log("[CoachLog] Final grid days:", finalDays);

        setCalendarDays(finalDays);
        setActiveDays(new Set(finalDays)); // кликаем только по показанным датам
      } catch (e) {
        console.error("loadCoachLog:", e);
        setMembers([]);
        setCalendarDays([]);
        setActiveDays(new Set());
        setAttendances([]);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    void loadCoachLog(selectedGroupId, month);
  }, [selectedGroupId, month, loadCoachLog]);

  /* -------- attendance toggle -------- */
  const isChecked = useCallback(
    (userId: string | number, date: string) =>
      attendances.some(
        (a) => String(a.userId) === String(userId) && a.visitDate === date
      ),
    [attendances]
  );

  const findAttendance = useCallback(
    (userId: string | number, date: string) =>
      attendances.find(
        (a) => String(a.userId) === String(userId) && a.visitDate === date
      ),
    [attendances]
  );

  const addAttendance = useCallback(
    async (userId: string | number, date: string) => {
      if (!groupId) return;
      const body = {
        userId: Number(userId),
        groupId: Number(groupId),
        visitDate: `${date}`,
      };
      console.log(body);
      const fd = new FormData();
      fd.append(
        "AttendanceDataJson",
        new Blob([JSON.stringify(body)], { type: "application/json" })
      );
      await logFetchJSON(
        `${API_HOST}/api/coachlog/add-attendance`,
        { method: "POST", body: fd },
        "ADD ATT"
      );
      setAttendances((prev) => [
        ...prev,
        { id: crypto.randomUUID(), userId, groupId: groupId!, visitDate: date },
      ]);
    },
    [groupId]
  );

  const removeAttendance = useCallback(
    async (userId: string | number, date: string) => {
      if (!groupId) return;
      const hit = findAttendance(userId, date);
      if (!hit) return;
      const body = {
        id: hit.id,
        userId: Number(userId),
        groupId: Number(groupId),
        visitDate: `${date}T00:00:00Z`,
      };
      const fd = new FormData();
      fd.append(
        "AttendanceDataJson",
        new Blob([JSON.stringify(body)], { type: "application/json" })
      );
      await logFetchJSON(
        `${API_HOST}/api/coachlog/remove-attendance`,
        { method: "DELETE", body: fd },
        "DEL ATT"
      );
      setAttendances((prev) =>
        prev.filter((a) => !(a.userId === userId && a.visitDate === date))
      );
    },
    [groupId, findAttendance]
  );

  const toggleAttendance = useCallback(
    async (userId: string | number, date: string) => {
      try {
        if (!activeDays.has(date)) return; // кликаем только по показанным датам
        if (isChecked(userId, date)) await removeAttendance(userId, date);
        else await addAttendance(userId, date);
      } catch (e) {
        console.error("toggleAttendance:", e);
        alert("Не удалось изменить посещение");
      }
    },
    [isChecked, addAttendance, removeAttendance, activeDays]
  );

  const visitsCount = useMemo(() => {
    const map = new Map<string | number, number>();
    for (const a of attendances)
      map.set(a.userId, (map.get(a.userId) ?? 0) + 1);
    return map;
  }, [attendances]);

  const handleMembersSaved = useCallback(() => {
    void loadCoachLog(selectedGroupId, month);
  }, [selectedGroupId, month, loadCoachLog]);

  return (
    <div className="coachlog-page">
      <h2>Журнал</h2>
      <aside className="coachlog-sidebar">
        <GroupList
          groups={groups}
          selectedId={selectedGroupId}
          onSelect={setSelectedGroupId}
        />
      </aside>
      <main>
        <div className="toolbar">
          <div />
          <MonthPicker value={month} onChange={setMonth} />
        </div>

        <div className="grid-wrap">
          <CalendarGrid
            month={month}
            days={calendarDays} // <- только расписание (+extra + посещённые)
            activeDays={activeDays} // <- кликаются только показанные
            members={members}
            visitsCount={visitsCount}
            isLoading={isLoading}
            isChecked={isChecked}
            onToggle={toggleAttendance}
          />
        </div>

        <MembersEditor
          groupId={selectedGroupId ?? undefined}
          currentMembers={members}
          onSaved={handleMembersSaved}
        />
      </main>
    </div>
  );
}

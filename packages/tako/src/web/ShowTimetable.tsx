import type { ShowView } from "../shared/show-view.js";
import { useT } from "./i18n.js";
import { ScrollRegion } from "./ScrollRegion.js";

type Timetable = Extract<ShowView, { kind: "timetable" }>;
type Item = Timetable["items"][number];

const minutesOf = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

interface Placed {
  item: Item;
  start: number;
  end: number;
  lane: number;
  lanes: number;
}

/** 時刻の重なる予定を、横に並べる。続けて重なるまとまりの中では、同じ幅にする。 */
export function placeItems(items: Item[]): Placed[] {
  const placed: Placed[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = 0;
  const close = () => {
    const lanes = Math.max(0, ...cluster.map(({ lane }) => lane + 1));
    for (const entry of cluster) entry.lanes = lanes;
    cluster = [];
  };
  const sorted = items
    .map((item) => ({
      item,
      start: minutesOf(item.start),
      end: minutesOf(item.end),
    }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  for (const { item, start, end } of sorted) {
    if (start >= clusterEnd) close();
    const busy = new Set(
      cluster.filter((other) => other.end > start).map(({ lane }) => lane),
    );
    let lane = 0;
    while (busy.has(lane)) lane += 1;
    const entry = { item, start, end, lane, lanes: 1 };
    cluster.push(entry);
    placed.push(entry);
    clusterEnd = Math.max(cluster.length === 1 ? 0 : clusterEnd, end);
  }
  close();
  return placed;
}

/** いちばん短い予定の名前が 1 行読める高さにする。 */
const READABLE_PX = 24;

/** 列を日や人や場所、縦を時刻にした時間割。 */
export function ShowTimetable({ view }: { view: Timetable }) {
  const t = useT();
  const starts = view.items.map(({ start }) => minutesOf(start));
  const ends = view.items.map(({ end }) => minutesOf(end));
  const from = Math.floor(Math.min(...starts) / 60);
  const to = Math.ceil(Math.max(...ends) / 60);
  const shortest = Math.min(
    ...view.items.map((item) => minutesOf(item.end) - minutesOf(item.start)),
  );
  const scale = Math.min(3, Math.max(0.8, READABLE_PX / shortest));
  const hours = Array.from(
    { length: to - from + 1 },
    (_, index) => from + index,
  );
  const at = (minutes: number) => (minutes - from * 60) * scale;
  const height = at(to * 60);
  return (
    <ScrollRegion label={view.title ?? t("show.timetable")}>
      <div
        className="show-timetable"
        style={{
          gridTemplateColumns: `3rem repeat(${view.columns.length}, minmax(7rem, 1fr))`,
        }}
      >
        <span />
        {view.columns.map((column, index) => (
          <strong key={`${index}:${column}`}>{column}</strong>
        ))}
        <div className="show-hours" style={{ height }} aria-hidden="true">
          {hours.map((hour) => (
            <span key={hour} style={{ top: at(hour * 60) }}>
              {hour}:00
            </span>
          ))}
        </div>
        {view.columns.map((column, index) => (
          <ul
            key={`${index}:${column}`}
            aria-label={column}
            style={{ height, backgroundSize: `100% ${60 * scale}px` }}
          >
            {placeItems(view.items.filter((item) => item.column === index)).map(
              ({ item, start, end, lane, lanes }, order) => (
                <li
                  key={`${order}:${item.start}:${item.name}`}
                  title={[`${item.start}–${item.end}`, item.name, item.note]
                    .filter(Boolean)
                    .join("\n")}
                  style={{
                    top: at(start),
                    height: (end - start) * scale - 2,
                    left: `${(lane / lanes) * 100}%`,
                    width: `calc(${100 / lanes}% - 2px)`,
                  }}
                >
                  <strong>{item.name}</strong>{" "}
                  <span>
                    {item.start}–{item.end}
                  </span>
                  {item.note && <small>{item.note}</small>}
                </li>
              ),
            )}
          </ul>
        ))}
      </div>
    </ScrollRegion>
  );
}

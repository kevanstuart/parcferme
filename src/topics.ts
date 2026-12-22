import {
	bool,
	type Infer,
	list,
	num,
	obj,
	type Patch,
	record,
	str,
} from "./shape.ts";

/**
 * Shapes of the topics this package knows (see "Fields worth knowing" in CLAUDE.md). Field
 * names and types come from the feed as seen in 2026; run the drift script on your own
 * recordings to check them. Adding a topic or a field is never a breaking change.
 *
 * Values stay exactly as the feed sends them: times, gaps and positions are strings, colours
 * have no `#`. The helpers parse them.
 */

const speed = obj({
	Value: str,
	Status: num,
	OverallFastest: bool,
	PersonalFastest: bool,
});

const statValue = obj({ Value: str, Position: num });

export const topicShapes = {
	Heartbeat: obj({ Utc: str }),

	SessionInfo: obj({
		Meeting: obj({
			Key: num,
			Name: str,
			OfficialName: str,
			Location: str,
			Number: num,
			Country: obj({ Key: num, Code: str, Name: str }),
			Circuit: obj({ Key: num, ShortName: str }),
		}),
		SessionStatus: str,
		ArchiveStatus: obj({ Status: str }),
		Key: num,
		/** `Practice`, `Qualifying` or `Race`. `Name` tells sprint sessions apart. */
		Type: str,
		/** The practice number. */
		Number: num,
		Name: str,
		/** Local time at the circuit; subtract `GmtOffset` for UTC. */
		StartDate: str,
		EndDate: str,
		GmtOffset: str,
		/** The session's archive path. */
		Path: str,
	}),

	/** Keyed by racing number. */
	DriverList: record(
		obj({
			RacingNumber: str,
			BroadcastName: str,
			FullName: str,
			Tla: str,
			Line: num,
			TeamName: str,
			/** Hex without `#`. */
			TeamColour: str,
			FirstName: str,
			LastName: str,
			Reference: str,
			HeadshotUrl: str,
			/** Seen in 2026 sessions; meaning unknown. */
			PublicIdRight: str,
		}),
	),

	TimingData: obj({
		/** Keyed by racing number. */
		Lines: record(
			obj({
				RacingNumber: str,
				Line: num,
				/** A string: `"1"`. */
				Position: str,
				ShowPosition: bool,
				/** `"+1.204"`, `"1L"`, `"LAP 23"` (the leader) or `""`. */
				GapToLeader: str,
				IntervalToPositionAhead: obj({ Value: str, Catching: bool }),
				/** Practice and qualifying: `"+0.412"` or `""` (the fastest car). */
				TimeDiffToFastest: str,
				/** Practice and qualifying: `"+0.412"` or `""` (the fastest car). */
				TimeDiffToPositionAhead: str,
				Retired: bool,
				InPit: bool,
				PitOut: bool,
				Stopped: bool,
				Status: num,
				NumberOfLaps: num,
				NumberOfPitStops: num,
				Sectors: list(
					obj({
						Stopped: bool,
						Value: str,
						PreviousValue: str,
						Status: num,
						OverallFastest: bool,
						PersonalFastest: bool,
						/** Mini-sectors. Status `2064` is the pit lane, `0` not reached yet. */
						Segments: list(obj({ Status: num })),
					}),
				),
				Speeds: obj({ I1: speed, I2: speed, FL: speed, ST: speed }),
				BestLapTime: obj({ Value: str, Lap: num }),
				LastLapTime: speed,
				/** Qualifying: one entry per part. */
				BestLapTimes: list(obj({ Value: str, Lap: num })),
				/** Qualifying: one entry per part. Note the lowercase `t` in `Diffto`. */
				Stats: list(
					obj({ TimeDiffToFastest: str, TimeDifftoPositionAhead: str }),
				),
				KnockedOut: bool,
				/** Seen false for every car, even in the drop zone: don't rely on it. */
				Cutoff: bool,
			}),
		),
		Withheld: bool,
		/** Qualifying part: 1, 2 or 3. */
		SessionPart: num,
		/** Qualifying: how many cars take part in each part. */
		NoEntries: list(num),
		/** The 107% time, not the drop-zone time. */
		CutOffTime: str,
		/** Qualifying: the cut-off rule as a whole-number string, e.g. `"107"`. */
		CutOffPercentage: str,
	}),

	TimingAppData: obj({
		/** Keyed by racing number. */
		Lines: record(
			obj({
				RacingNumber: str,
				Line: num,
				GridPos: str,
				/** The last entry is the current tyre. */
				Stints: list(
					obj({
						LapFlags: num,
						Compound: str,
						New: str,
						TyresNotChanged: str,
						TotalLaps: num,
						StartLaps: num,
						LapTime: str,
						LapNumber: num,
					}),
				),
			}),
		),
	}),

	TimingStats: obj({
		Withheld: bool,
		SessionType: str,
		/** Keyed by racing number. */
		Lines: record(
			obj({
				RacingNumber: str,
				Line: num,
				PersonalBestLapTime: obj({ Value: str, Lap: num, Position: num }),
				BestSectors: list(statValue),
				BestSpeeds: obj({
					I1: statValue,
					I2: statValue,
					FL: statValue,
					ST: statValue,
				}),
			}),
		),
	}),

	/** `"1"` green, `"2"` yellow, `"4"` SC, `"5"` red, `"6"` VSC, `"7"` VSC ending. */
	TrackStatus: obj({ Status: str, Message: str }),

	/**
	 * Only updates when the clock starts or stops. While `Extrapolating`, count `Remaining`
	 * down from `Utc` (which is when `Remaining` was set, not "now").
	 */
	ExtrapolatedClock: obj({ Utc: str, Remaining: str, Extrapolating: bool }),

	LapCount: obj({ CurrentLap: num, TotalLaps: num }),

	RaceControlMessages: obj({
		Messages: list(
			obj({
				Utc: str,
				Lap: num,
				Category: str,
				Message: str,
				Flag: str,
				Scope: str,
				Sector: num,
				RacingNumber: str,
				Status: str,
				Mode: str,
			}),
		),
	}),
} as const;

export type Topic = keyof typeof topicShapes;

/** The merged state of a known topic. */
export type TopicState<T extends Topic> = Infer<(typeof topicShapes)[T]>;

/** An update for a known topic. */
export type TopicPatch<T extends Topic> = Patch<(typeof topicShapes)[T]>;

/** True if this package knows the topic's shape. */
export function isTopic(name: string): name is Topic {
	return Object.hasOwn(topicShapes, name);
}

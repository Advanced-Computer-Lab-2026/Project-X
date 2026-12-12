// Seeds the dedicated study rooms shown in the Empty Room Finder.
//
//   node seed/seedStudyRooms.js            adds whatever is missing, never changes existing rooms
//   node seed/seedStudyRooms.js --refresh  also resets name / building / branch / active flag to the values below
//
// Safe to rerun: rooms are matched by room code, so nothing is duplicated.
// To close a study room later, set isActive to false on its document; to add one, add a row below.
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import StudyRoom from '../models/StudyRoom.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const refresh = process.argv.includes('--refresh');
const writeOperator = refresh ? '$set' : '$setOnInsert';

// Codes follow the campus pattern XY.FZZ like every other room: X = building (A-D), Y = branch (2-7),
// F = floor number, ZZ = room number. These are empty rooms turned into study rooms: none of these codes is
// used by any lecture, tutorial or lab in any term (checked against every course offering's slot locations).
// Students tell a study room apart by the "Study room" label in the finder, not by its code.
const room = (roomCode) => ({
    roomCode,
    name: 'Study Room',
    building: roomCode[0],
    branch: Number(roomCode[1]),
});
const studyRooms = [
    // Building A: no classes are scheduled in it at all
    'A2.101', 'A4.101', 'A5.201', 'A7.101',
    // Building B
    'B2.111', 'B4.111', 'B6.111', 'B7.101',
    // Building C
    'C2.111', 'C4.111', 'C5.111', 'C7.111',
    // Building D
    'D2.111', 'D4.111', 'D5.111', 'D7.111',
].map(room);

async function seed() {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Add it to server/.env first.');
    await mongoose.connect(process.env.MONGO_URI);
    console.log(`Connected to database "${mongoose.connection.name}"${refresh ? ' (refresh mode)' : ''}`);

    const result = await StudyRoom.bulkWrite(
        studyRooms.map((room) => ({
            updateOne: {
                filter: { roomCode: room.roomCode },
                update: { [writeOperator]: { ...room, isActive: true } },
                upsert: true,
            },
        }))
    );
    console.log(`Study rooms: ${result.upsertedCount} added, ${result.matchedCount} already existed, ${studyRooms.length} total in the seed list.`);
}

seed()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());

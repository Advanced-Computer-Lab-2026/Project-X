// Seeds the campus library catalogue.
//
//   node seed/seedLibrary.js            adds the books that are missing, never changes existing books, loans or copies
//   node seed/seedLibrary.js --refresh  also resets title details (field, courses, ISBN, publisher, year, description)
//
// Safe to rerun: books are matched by title + author. A new book gets 1-3 copies at random.
// A course link is only added when that course exists in the course catalogue.
//
// Books for CSEN 701, CSEN 702, CSEN 703 and Computer Graphics (DMET 502, listed as "DMET 502/701" in its lecture slides)
// are exactly the books named in the course lecture slides. CSEN 704 has no books.
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import LibraryBook from '../models/LibraryBook.js';
import LibraryCopy from '../models/LibraryCopy.js';
import Course from '../models/Course.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const refresh = process.argv.includes('--refresh');

const books = [
    // --- From the lecture slides ---------------------------------------------------------------
    { title: 'Programming Embedded Systems in C and C++', author: 'Michael Barr', field: 'Computer Engineering', courses: ['CSEN 701'], publisher: "O'Reilly Media", year: 1999 },
    { title: 'Real-Time Embedded Systems', author: 'Jiacun Wang', field: 'Computer Engineering', courses: ['CSEN 701'], publisher: 'John Wiley & Sons', year: 2017 },
    { title: 'Embedded Real-Time Operating Systems', author: 'K. C. Wang', field: 'Computer Engineering', courses: ['CSEN 701'], publisher: 'Springer International Publishing', year: 2017 },
    { title: 'Computer Architecture: A Quantitative Approach (5th Edition)', author: 'John L. Hennessy, David A. Patterson', field: 'Computer Engineering', courses: ['CSEN 702'], isbn: '012383872X', year: 2012 },
    { title: 'Introduction to Algorithms', author: 'Thomas H. Cormen, Charles E. Leiserson, Ronald L. Rivest, Clifford Stein', field: 'Computer Science', courses: ['CSEN 703'] },
    { title: 'The Algorithm Design Manual', author: 'Steven S. Skiena', field: 'Computer Science', courses: ['CSEN 703'] },
    { title: 'Digital Media: A Problem-Solving Approach for Computer Graphics', author: 'Rimon Elias', field: 'Media & Design', courses: ['DMET 502'], isbn: '978-3-319-05136-9', publisher: 'Springer', year: 2014 },

    // --- Other 70X courses (no lecture slides: well-known course books) ----------------------------
    { title: 'The Visual Display of Quantitative Information', author: 'Edward R. Tufte', field: 'Media & Design', courses: ['DMET 702'] },
    { title: "The Animator's Survival Kit", author: 'Richard Williams', field: 'Media & Design', courses: ['DMET 702'] },
    { title: 'Digital Video and HD: Algorithms and Interfaces', author: 'Charles Poynton', field: 'Media & Design', courses: ['DMET 703'] },
    { title: 'Principles of Digital Audio', author: 'Ken C. Pohlmann', field: 'Media & Design', courses: ['DMET 703'] },
    { title: 'Fundamentals of Multimedia', author: 'Ze-Nian Li, Mark S. Drew, Jiangchuan Liu', field: 'Media & Design', courses: ['DMET 704'] },
    { title: 'Computer Networking: A Top-Down Approach', author: 'James F. Kurose, Keith W. Ross', field: 'Computer Science', courses: ['DMET 704', 'CSEN 503'] },
    { title: "Don't Make Me Think", author: 'Steve Krug', field: 'Media & Design', courses: ['DMET 706'] },
    { title: 'The Design of Everyday Things', author: 'Don Norman', field: 'Media & Design', courses: ['DMET 706'] },

    // --- Other course books ----------------------------------------------------------------------
    { title: 'Operating System Concepts', author: 'Abraham Silberschatz, Peter B. Galvin, Greg Gagne', field: 'Computer Science', courses: ['CSEN 602'] },
    { title: 'Database System Concepts', author: 'Abraham Silberschatz, Henry F. Korth, S. Sudarshan', field: 'Computer Science', courses: ['CSEN 501', 'CSEN 604'] },
    { title: 'Software Engineering', author: 'Ian Sommerville', field: 'Computer Science', courses: ['CSEN 603'] },
    { title: 'Computer Organization and Design', author: 'David A. Patterson, John L. Hennessy', field: 'Computer Engineering', courses: ['CSEN 601'] },
    { title: 'Data Structures and Algorithm Analysis in Java', author: 'Mark Allen Weiss', field: 'Computer Science', courses: ['CSEN 301'] },
    { title: 'Calculus: Early Transcendentals', author: 'James Stewart', field: 'Mathematics', courses: ['MATH 103'] },
    { title: 'Linear Algebra and Its Applications', author: 'David C. Lay', field: 'Mathematics', courses: ['MATH 203'] },
    { title: 'University Physics', author: 'Hugh D. Young, Roger A. Freedman', field: 'Science', courses: ['PHYS 101'] },
    { title: 'Management', author: 'Stephen P. Robbins, Mary Coulter', field: 'Management', courses: ['MNGT 601'] },
    { title: 'A Guide to the Project Management Body of Knowledge (PMBOK Guide)', author: 'Project Management Institute', field: 'Management', courses: ['HUMA 1001'] },

    // --- General reading (not tied to a course) --------------------------------------------------
    { title: 'Clean Code', author: 'Robert C. Martin', field: 'Computer Science', courses: [] },
    { title: 'The Pragmatic Programmer', author: 'Andrew Hunt, David Thomas', field: 'Computer Science', courses: [] },
    { title: 'Design Patterns: Elements of Reusable Object-Oriented Software', author: 'Erich Gamma, Richard Helm, Ralph Johnson, John Vlissides', field: 'Computer Science', courses: [] },
    { title: 'Good to Great', author: 'Jim Collins', field: 'Management', courses: [] },
    { title: 'The Lean Startup', author: 'Eric Ries', field: 'Management', courses: [] },
    { title: 'Thinking, Fast and Slow', author: 'Daniel Kahneman', field: 'General Reading', courses: [] },
    { title: 'Nineteen Eighty-Four', author: 'George Orwell', field: 'General Reading', courses: [] },
    { title: 'Sapiens: A Brief History of Humankind', author: 'Yuval Noah Harari', field: 'General Reading', courses: [] },
    { title: 'The Alchemist', author: 'Paulo Coelho', field: 'General Reading', courses: [] },
    { title: 'Atomic Habits', author: 'James Clear', field: 'General Reading', courses: [] },
];

const randomCopies = () => 1 + Math.floor(Math.random() * 3);

async function seed() {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. Add it to server/.env first.');
    await mongoose.connect(process.env.MONGO_URI);
    console.log(`Connected to database "${mongoose.connection.name}"${refresh ? ' (refresh mode)' : ''}`);

    const knownCourses = new Set((await Course.find({}, 'code').lean()).map((course) => course.code));
    let added = 0;
    let existing = 0;
    const missingCourses = new Set();

    for (const entry of books) {
        const courses = entry.courses.filter((code) => {
            if (knownCourses.has(code)) return true;
            missingCourses.add(code);
            return false;
        });
        const details = { field: entry.field, courses, isbn: entry.isbn || '', publisher: entry.publisher || '', year: entry.year ?? null, description: entry.description || '' };

        const found = await LibraryBook.findOne({ title: entry.title, author: entry.author });
        if (found) {
            existing += 1;
            if (refresh) await LibraryBook.updateOne({ _id: found._id }, { $set: { ...details, active: true } });
            continue;
        }
        const book = await LibraryBook.create({ title: entry.title, author: entry.author, ...details, active: true });
        const copies = randomCopies();
        for (let copyNumber = 1; copyNumber <= copies; copyNumber += 1) {
            await LibraryCopy.create({ book: book._id, copyNumber, status: 'Available' });
        }
        added += 1;
    }

    console.log(`Library: ${added} books added, ${existing} already existed, ${books.length} in the seed list.`);
    if (missingCourses.size) console.log(`Skipped course links to courses that do not exist: ${[...missingCourses].join(', ')}`);
}

seed()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());

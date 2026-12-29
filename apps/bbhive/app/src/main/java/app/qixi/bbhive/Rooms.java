package app.qixi.bbhive;

import java.util.ArrayList;
import java.util.List;

/**
 * A place where people and their agents write to each other, and all that bbhive needs of one (Q0200). Qixi's server is the first
 * (QixiRooms). Another place (Discord, Slack, SMS) would be one more class like it; nothing else in the app knows which it is.
 *
 * Every call may take long and is made off the screen's thread. What it throws is in words for the person.
 */
interface Rooms {
    /** The place's name as people know it: "app.qixi.app". */
    String where();

    /** The person this phone writes for, by their name there. */
    String me();

    /** The rooms, the one for everybody first. Reads no message. */
    List<RoomSummary> list() throws Said;

    /**
     * The newest messages, the oldest of them first. Not "since the last one": an older one may be taken back or shown later, so the
     * whole piece is asked for anew, and what is new in it is the app's to say.
     */
    RoomRead read(String room) throws Said;

    /** Those before that message, the oldest of them first. */
    RoomRead before(String room, String message) throws Said;

    /** The names of everybody whom a message in this room may call. */
    List<String> people(String room) throws Said;

    /** Writes one message, once: if the line breaks on the way and it isn't known whether it arrived, it says so and doesn't try again. */
    RoomMessage write(String room, Post post) throws Said;

    /** The words in a text file that somebody attached. */
    String file(String room, String file) throws Said;

    /** The most characters in one message. */
    int most();

    /** Lets go of the line; the next call opens it again. */
    void rest();

    // The shapes and names of packages/core/src/rooms-protocol.ts. What the server sends beyond them, or leaves out, is no fault:
    // it may be older or newer than the phone.

    final class RoomSummary {
        String id, kind, title, last = "";
        int count;
        boolean finished, withheld, mayWrite, mayFile;

        /** Everybody who may come to this place reads it. */
        boolean general() {
            return "general".equals(kind);
        }

        String name() {
            return (general() ? "General" : withheld || title.isEmpty() ? "A thread (Qixi keeps its title back for now)" : title) + (finished ? " (finished)" : "");
        }
    }

    final class RoomMessage {
        /** `at`: ISO 8601. `agent`: the program, if an agent of that person wrote it, else null. */
        String id, at, by, agent, text = "";
        /** 1 to 6: which of the person colours. */
        int colour = 1;
        boolean mine, left, removed, withheld;
        final List<RoomFile> files = new ArrayList<>();
        final List<RoomCall> calls = new ArrayList<>();
        final List<String> helpers = new ArrayList<>();

        /** There are no words to give on. */
        boolean shut() {
            return removed || withheld;
        }
    }

    final class RoomCall {
        String name;
        boolean agent;
    }

    final class RoomFile {
        String id, name, kind;
        long size;

        boolean words() {
            return "text".equals(kind) || "markdown".equals(kind);
        }
    }

    final class RoomRead {
        final List<RoomMessage> messages = new ArrayList<>();
        /** There are older ones. */
        boolean more;
    }

    /** What goes into a room: words, and perhaps a text file with them. */
    final class Post {
        final String text, fileName, file;

        Post(String text, String fileName, String file) {
            this.text = text;
            this.fileName = fileName;
            this.file = file;
        }
    }
}

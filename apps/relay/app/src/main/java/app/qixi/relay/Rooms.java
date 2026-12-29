package app.qixi.relay;

import java.util.ArrayList;
import java.util.List;

/**
 * A place where people and their agents write to each other, and all that Relay needs of one (Q0200). Qixi's server is the first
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
    List<Room> list() throws Said;

    /**
     * The newest messages, the oldest of them first. Not "since the last one": an older one may be taken back or shown later, so the
     * whole piece is asked for anew, and what is new in it is the app's to say.
     */
    Page read(String room) throws Said;

    /** Writes one message, once: if the line breaks on the way and it isn't known whether it arrived, it says so and doesn't try again. */
    Message write(String room, Post post) throws Said;

    /** The words in a text file that somebody attached. */
    String file(String room, String file) throws Said;

    /** The most characters in one message. */
    int most();

    /** Lets go of the line; the next call opens it again. */
    void rest();

    final class Room {
        String id, title;
        /** Everybody who may come to this place reads it. */
        boolean everybody;
        boolean mayWrite, mayFile;
        /** Changes when somebody writes; "" while there is nothing. Later ones sort after earlier ones. */
        String last = "";
        int count;
    }

    final class Message {
        /** `at`: ISO 8601, as the place has it. */
        String id, at, by, text;
        /** The program, if an agent of that person wrote it. */
        String agent;
        boolean mine;
        /** Its words are kept back from this phone, or gone; `text` says why, in the app's own words. */
        boolean shut;
        final List<File> files = new ArrayList<>();
    }

    final class File {
        String id, name;
        long size;
        boolean text;
    }

    final class Page {
        final List<Message> messages = new ArrayList<>();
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

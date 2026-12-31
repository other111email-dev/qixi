// Sends its message over and over: 8 data bits, no parity, 1 stop bit, lowest bit first, CLOCKS clocks a bit.
`timescale 1ns / 1ps
module uart_tx #(parameter CLOCKS = 8) (
    input  wire clk,
    input  wire rst,
    output wire tx
);
    localparam LETTERS = 3;
    wire [8*LETTERS-1:0] message = "Hi!";
    reg [$clog2(CLOCKS)-1:0] tick;
    reg [3:0] at;      // 0 start, 1 to 8 data, 9 stop
    reg [1:0] letter;
    wire [7:0] now = message[8 * (LETTERS - 1 - letter) +: 8];

    assign tx = rst | (at == 4'd9) | (at != 4'd0 & now[at - 4'd1]);

    always @(posedge clk or posedge rst)
        if (rst) begin
            tick   <= 0;
            at     <= 4'd0;
            letter <= 2'd0;
        end else if (tick != CLOCKS - 1) tick <= tick + 1'b1;
        else begin
            tick <= 0;
            if (at != 4'd9) at <= at + 4'd1;
            else begin
                at     <= 4'd0;
                letter <= letter == LETTERS - 1 ? 2'd0 : letter + 2'd1;
            end
        end
endmodule

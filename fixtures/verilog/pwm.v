// A 4-bit PWM for a GAL16V8's pins (KiCad's Logic_Programmable:GAL16V8): on for {i6,i5,i4,i3} of every 16 clocks.
`timescale 1ns / 1ps
module pwm (
    input  wire clk,            // pin 1
    input  wire i2,             // reset, high
    input  wire i3, i4, i5, i6, // the duty, i3 the lowest bit
    output reg  io1
);
    reg [3:0] count;

    always @(posedge clk or posedge i2)
        if (i2) begin
            count <= 4'd0;
            io1   <= 1'b0;
        end else begin
            count <= count + 4'd1;
            io1   <= count < {i6, i5, i4, i3};
        end
endmodule

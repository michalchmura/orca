on run argv
  tell application "System Events"
    if not (exists process "SecurityAgent") then error "no SecurityAgent process"
    tell process "SecurityAgent"
      set n to count of windows
      if n is 0 then error "SecurityAgent has no window"
      set w to window 1
      set what to ""
      repeat with t in static texts of w
        set what to what & (value of t as text) & " | "
      end repeat
      set bs to name of buttons of w
      set hasField to (count of text fields of w) > 0
      if hasField then
        set focused of text field 1 of w to true
        set value of text field 1 of w to item 1 of argv
      end if
      click button "Always Allow" of w
      set AppleScript's text item delimiters to ","
      return "clicked Always Allow; password field=" & hasField & "; text=" & what & "; buttons=" & (bs as text)
    end tell
  end tell
end run

// Sends the helper a request and turns into an approved program while the request is still unread.
// With a process id check the helper would see only the approved program.
#include <dispatch/dispatch.h>
#include <stdio.h>
#include <unistd.h>
#include <xpc/xpc.h>
int main(int argc, char **argv) {
  if (argc < 3) return 2;
  xpc_connection_t c = xpc_connection_create_mach_service(argv[1], NULL, 0);
  xpc_connection_set_event_handler(c, ^(xpc_object_t e) { (void)e; });
  xpc_connection_activate(c);
  xpc_object_t m = xpc_dictionary_create(NULL, NULL, 0);
  xpc_connection_send_message_with_reply(c, m, dispatch_get_global_queue(0, 0), ^(xpc_object_t r) { (void)r; });
  sleep(1);
  execv(argv[2], argv + 2);
  return 3;
}

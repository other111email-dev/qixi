/* ngspice's code models as part of the program (Q0096). ngspice loads them as plug-ins (load_opus in this file, dev.c);
 * a browser build has them inside: `codemodel builtin` in spinit adds them all. The lists are the ones cmpp writes.
 * Appended to src/spicelib/devices/dev.c by build.sh. Left out: `table` (GPL-2.0-or-later) as in Qixi's own copy
 * (Q0048), and d_process and d_cosim, which start a program or load a library. */
#include <stdarg.h>
#include "ngspice/cm.h"
#include "ngspice/dstring.h"
#include "ngspice/inertial.h"
#include "spice2poly/cmextrn.h"
#include "digital/cmextrn.h"
#include "analog/cmextrn.h"
#include "xtradev/cmextrn.h"
#include "xtraevt/cmextrn.h"
#include "tlines/cmextrn.h"
#include "spice2poly/udnextrn.h"
#include "digital/udnextrn.h"
#include "analog/udnextrn.h"
#include "xtradev/udnextrn.h"
#include "xtraevt/udnextrn.h"
#include "tlines/udnextrn.h"

static SPICEdev *qixi_models[] = {
#include "spice2poly/cminfo.h"
#include "digital/cminfo.h"
#include "analog/cminfo.h"
#include "xtradev/cminfo.h"
#include "xtraevt/cminfo.h"
#include "tlines/cminfo.h"
    NULL
};
static Evt_Udn_Info_t *qixi_udns[] = {
#include "spice2poly/udninfo.h"
#include "digital/udninfo.h"
#include "analog/udninfo.h"
#include "xtradev/udninfo.h"
#include "xtraevt/udninfo.h"
#include "tlines/udninfo.h"
    NULL
};
static int qixi_builtin_models(void)
{
    add_device((int) (sizeof(qixi_models) / sizeof(qixi_models[0])) - 1, qixi_models, 1);
    add_udn((int) (sizeof(qixi_udns) / sizeof(qixi_udns[0])) - 1, qixi_udns);
    return 0;
}

/* fopen_with_path, cm_message_printf, cm_is_inertial: the end of ngspice's own dlmain.c, put here by static-models.sh. */
#include "ngspice/cpextern.h"
/* What the program gives plug-ins under this name (coreInfo in cmexport.c). */
bool cm_getvar(char *name, enum cp_types type, void *retval, size_t rsize) { return cp_getvar(name, type, retval, rsize); }
#include "builtin-helpers.c"

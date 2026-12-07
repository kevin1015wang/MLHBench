"use client";

import type { Table as TanstackTable } from "@tanstack/react-table";
import {
  ChevronDown,
  Download,
  Filter,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import * as React from "react";
import {
  matchesJudgedByFilter,
  UNJUDGED_FILTER_VALUE,
} from "@/components/projects/project-judges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ProjectJudge } from "@/lib/store";
import { cn } from "@/lib/utils";

export type ViewMode = "default" | "judging" | "review";

interface ViewModeDropdownProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
}

const viewModeLabels: Record<ViewMode, string> = {
  default: "Default View",
  judging: "Judging View",
  review: "Review View",
};

export function ViewModeDropdown({
  viewMode,
  onViewModeChange,
}: ViewModeDropdownProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-10 gap-2">
          {viewModeLabels[viewMode]}
          <ChevronDown className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>View Mode</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(Object.keys(viewModeLabels) as ViewMode[]).map((mode) => (
          <DropdownMenuCheckboxItem
            key={mode}
            checked={viewMode === mode}
            onCheckedChange={(checked) => {
              if (checked) onViewModeChange(mode);
            }}
            onSelect={(e) => e.preventDefault()}
          >
            {viewModeLabels[mode]}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface DataTableToolbarProps<TData> {
  table: TanstackTable<TData>;
  onRunAll?: () => void;
  onRunSelected?: (selectedIds: string[]) => void;
  onRerunFailed?: () => void;
  // Set when the event has Entire-judged prize categories; adds an
  // "Entire judging" option to the Run All Projects dropdown.
  onEntireJudging?: () => void;
  onImport?: () => void;
  onAddProject?: () => void;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  allProcessed?: boolean;
  hasNoProjects?: boolean;
  hasFailedProjects?: boolean;
  failedProjectsCount?: number;
  // Filter props
  status?: string[];
  onStatusChange?: (status: string[] | null) => void;
  complexity?: string[];
  onComplexityChange?: (complexity: string[] | null) => void;
  prizeTracks?: string[];
  onPrizeTracksChange?: (prizeTracks: string[] | null) => void;
  prizeCategories?: Array<{
    slug: string;
    name: string;
    short_name: string | null;
  }>;
  techStack?: string[];
  onTechStackChange?: (techStack: string[] | null) => void;
  techStackMode?: "intersection" | "union";
  onTechStackModeChange?: (mode: "intersection" | "union") => void;
  uniqueTechStack?: string[];
  hasGithub?: boolean;
  onHasGithubChange?: (hasGithub: boolean) => void;
  showMlhPrizesOnly?: boolean;
  onShowMlhPrizesOnlyChange?: (show: boolean) => void;
  judgedBy?: string;
  onJudgedByChange?: (judgedBy: string | null) => void;
  judgeOptions?: Array<{ id: string; name: string }>;
  judgesByProjectId?: Map<string, ProjectJudge[]>;
  // For calculating filter counts
  allProjects?: Array<{
    id: string;
    status: string;
    project_title?: string | null;
    technical_complexity?: string | null;
    tech_stack?: string[];
    github_url?: string | null;
    standardized_opt_in_prizes?: string[];
    csv_row?: unknown;
  }>;
  title?: string;
}

export function DataTableToolbar<TData>({
  table,
  onRunAll,
  onRunSelected,
  onRerunFailed,
  onEntireJudging,
  onImport,
  onAddProject,
  viewMode = "default",
  onViewModeChange,
  allProcessed = false,
  hasNoProjects = false,
  hasFailedProjects = false,
  failedProjectsCount = 0,
  status = [],
  onStatusChange,
  complexity = [],
  onComplexityChange,
  prizeTracks = [],
  onPrizeTracksChange,
  prizeCategories = [],
  techStack = [],
  onTechStackChange,
  techStackMode = "union",
  onTechStackModeChange,
  uniqueTechStack = [],
  hasGithub = false,
  onHasGithubChange,
  showMlhPrizesOnly = true,
  onShowMlhPrizesOnlyChange,
  judgedBy,
  onJudgedByChange,
  judgeOptions = [],
  judgesByProjectId,
  allProjects = [],
  title = "",
}: DataTableToolbarProps<TData>) {
  const selectedRows = table.getFilteredSelectedRowModel().rows;
  const selectedIds = selectedRows.map(
    (row) => (row.original as { id: string }).id,
  );
  const hasSelection = selectedIds.length > 0;
  const isFiltered =
    table.getState().columnFilters.length > 0 ||
    status.length > 0 ||
    complexity.length > 0 ||
    prizeTracks.length > 0 ||
    techStack.length > 0 ||
    hasGithub === true ||
    !!judgedBy ||
    // showMlhPrizesOnly === true ||  // Do not show reset button when showMlhPrizesOnly is true
    false;
  const [globalFilter, setGlobalFilter] = React.useState("");
  const [techStackSearch, setTechStackSearch] = React.useState("");
  const [prizeTrackSearch, setPrizeTrackSearch] = React.useState("");

  const filterCount =
    table.getState().columnFilters.length +
    (status.length > 0 ? 1 : 0) +
    (complexity.length > 0 ? 1 : 0) +
    (prizeTracks.length > 0 ? 1 : 0) +
    (techStack.length > 0 ? 1 : 0) +
    (hasGithub === true ? 1 : 0) +
    (judgedBy ? 1 : 0) +
    (showMlhPrizesOnly ? 1 : 0);

  React.useEffect(() => {
    const timeoutId = setTimeout(() => {
      table.setGlobalFilter(globalFilter);
    }, 300);
    return () => clearTimeout(timeoutId);
  }, [globalFilter, table]);

  const handleResetFilters = () => {
    table.resetColumnFilters();
    setGlobalFilter("");
    setTechStackSearch("");
    setPrizeTrackSearch("");
    onStatusChange?.(null);
    onComplexityChange?.(null);
    onPrizeTracksChange?.(null);
    onTechStackChange?.(null);
    onHasGithubChange?.(false);
    onJudgedByChange?.(null);
    onShowMlhPrizesOnlyChange?.(true);
  };

  // Filter tech stack list based on search
  const filteredTechStack = React.useMemo(() => {
    if (!techStackSearch.trim()) {
      return uniqueTechStack;
    }
    const searchLower = techStackSearch.toLowerCase();
    return uniqueTechStack.filter((tech) =>
      tech.toLowerCase().includes(searchLower),
    );
  }, [uniqueTechStack, techStackSearch]);

  // Filter prize category list based on search
  const filteredPrizeCategories = React.useMemo(() => {
    if (!prizeTrackSearch.trim()) {
      return prizeCategories;
    }
    const searchLower = prizeTrackSearch.toLowerCase();
    return prizeCategories.filter((cat) =>
      (cat.short_name || cat.name).toLowerCase().includes(searchLower),
    );
  }, [prizeCategories, prizeTrackSearch]);

  // Helper to get prize tracks safely from a project-like object
  const getProjectPrizeTracks = React.useCallback(
    (p: (typeof allProjects)[number]): string[] => {
      if (
        p.standardized_opt_in_prizes &&
        p.standardized_opt_in_prizes.length > 0
      ) {
        return p.standardized_opt_in_prizes;
      }
      if (
        p.csv_row &&
        typeof p.csv_row === "object" &&
        "prize_tracks" in p.csv_row
      ) {
        const tracks = (p.csv_row as { prize_tracks?: unknown }).prize_tracks;
        if (Array.isArray(tracks)) {
          return tracks.filter(
            (track): track is string => typeof track === "string",
          );
        }
      }
      return [];
    },
    [],
  );

  // Calculate filter counts (excluding the filter being counted)
  const getFilterCounts = React.useCallback(
    (
      filterType:
        | "status"
        | "complexity"
        | "prizeTrack"
        | "techStack"
        | "github"
        | "judgedBy"
        | "mlhPrize",
      filterValue: string,
    ) => {
      return allProjects.filter((project) => {
        // Apply all filters except the one being counted
        const matchesTitle =
          title === "" ||
          (project.project_title?.toLowerCase() ?? "").includes(
            title.toLowerCase(),
          );

        // For status: exclude current status filter, but include if it matches the value being counted
        const matchesStatus =
          filterType === "status"
            ? project.status === filterValue
            : status.length === 0 || status.includes(project.status);

        // For complexity: exclude current complexity filter, but include if it matches the value being counted
        const matchesComplexity =
          filterType === "complexity"
            ? project.technical_complexity === filterValue
            : complexity.length === 0 ||
              (project.technical_complexity &&
                complexity.includes(project.technical_complexity));

        // For prize track: exclude current prize track filter, but include if it matches the value being counted
        const projectPrizeTracks = getProjectPrizeTracks(project);
        const matchesPrizeTrack =
          filterType === "prizeTrack"
            ? projectPrizeTracks.includes(filterValue)
            : prizeTracks.length === 0 ||
              projectPrizeTracks.some((track) => prizeTracks.includes(track));

        // For tech stack: exclude current tech stack filter, but include if it matches the value being counted
        const projectTechStack = project.tech_stack ?? [];
        const hasTechStackMatch = (tech: string): boolean =>
          projectTechStack.some(
            (projectTech) => projectTech.toLowerCase() === tech.toLowerCase(),
          );
        const matchesTechStack =
          filterType === "techStack"
            ? hasTechStackMatch(filterValue)
            : techStack.length === 0 ||
              (projectTechStack.length > 0 &&
                (techStackMode === "intersection"
                  ? techStack.every(hasTechStackMatch)
                  : techStack.some(hasTechStackMatch)));

        // For github: exclude current github filter, but include if it matches the value being counted
        const hasGithubUrl = !!project.github_url;
        // Simplified GitHub filter logic: checked means MUST have GitHub, unchecked means ANY
        // But for counting, if filterType is 'github', we assume we are counting for a specific state
        // If filterType is NOT 'github', we apply the current `hasGithub` filter:
        // if hasGithub is true, we only include projects with GitHub.
        const matchesGithub =
          filterType === "github"
            ? filterValue === "true"
              ? hasGithubUrl
              : !hasGithubUrl
            : !hasGithub || hasGithubUrl;

        const matchesJudgedBy = matchesJudgedByFilter(
          filterType === "judgedBy" ? filterValue : judgedBy,
          judgesByProjectId?.get(project.id),
        );

        // For MLH Prize: check if project has any standardized opt-in prizes
        const hasMlhPrizes =
          (project.standardized_opt_in_prizes?.length ?? 0) > 0;
        const matchesMlhPrize =
          filterType === "mlhPrize"
            ? filterValue === "true"
              ? hasMlhPrizes
              : !hasMlhPrizes
            : !showMlhPrizesOnly || hasMlhPrizes;

        return (
          matchesTitle &&
          matchesStatus &&
          matchesComplexity &&
          matchesPrizeTrack &&
          matchesTechStack &&
          matchesGithub &&
          matchesJudgedBy &&
          matchesMlhPrize
        );
      }).length;
    },
    [
      allProjects,
      title,
      status,
      complexity,
      prizeTracks,
      techStack,
      techStackMode,
      hasGithub,
      judgedBy,
      judgesByProjectId,
      showMlhPrizesOnly,
      getProjectPrizeTracks,
    ],
  );

  const runButtonVariant = hasSelection
    ? "default"
    : hasNoProjects || allProcessed
      ? "outline"
      : "default";
  const runButtonClassName = hasSelection
    ? "gap-2 bg-(--mlh-blue) hover:bg-(--mlh-blue)/90 text-white"
    : hasNoProjects || allProcessed
      ? "gap-2"
      : "gap-2 bg-(--mlh-blue) hover:bg-(--mlh-blue)/90 text-white";
  const importVariant = hasNoProjects ? "default" : "outline";
  const importClassName = hasNoProjects
    ? "gap-2 bg-(--mlh-blue) hover:bg-(--mlh-blue)/90 text-white"
    : "gap-2";

  const handleRunClick = () => {
    if (hasSelection && onRunSelected) {
      onRunSelected(selectedIds);
    } else if (onRunAll) {
      onRunAll();
    }
  };

  // Review View has its own layout entirely (no table, no filters/run/import
  // controls) — just show the dropdown so the user can switch back out.
  if (viewMode === "review") {
    return (
      <div className="flex items-center justify-end">
        {onViewModeChange && (
          <ViewModeDropdown
            viewMode={viewMode}
            onViewModeChange={onViewModeChange}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-1 flex-wrap items-center gap-2">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search projects..."
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            className="h-10 pl-10 w-full lg:w-[200px]"
          />
        </div>
        {/* Filters */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="h-10 gap-2">
              <Filter className="h-4 w-4" />
              Filters {filterCount > 0 && `(${filterCount})`}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-[250px] max-h-[60vh] overflow-y-auto"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
            }}
          >
            <DropdownMenuLabel>Filters</DropdownMenuLabel>
            <DropdownMenuSeparator />

            {/* Prize Track Filter */}
            <DropdownMenuLabel className="text-xs font-normal">
              MLH Prize Track
            </DropdownMenuLabel>
            <div className="px-2 py-1.5 space-y-2">
              {prizeCategories.length > 5 && (
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                  <Input
                    placeholder="Search prize tracks..."
                    value={prizeTrackSearch}
                    onChange={(e) => setPrizeTrackSearch(e.target.value)}
                    className="h-8 pl-7 text-base md:text-xs"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  />
                </div>
              )}
              <div className="max-h-[200px] overflow-y-auto space-y-1">
                {filteredPrizeCategories.map((cat) => {
                  const count = getFilterCounts("prizeTrack", cat.slug);
                  const label = cat.short_name || cat.name;
                  return (
                    <div
                      key={cat.slug}
                      className="flex items-center space-x-2 px-2"
                    >
                      <Checkbox
                        id={`prize-track-${cat.slug}`}
                        checked={prizeTracks.includes(cat.slug)}
                        onCheckedChange={(checked) => {
                          if (onPrizeTracksChange) {
                            if (checked) {
                              onPrizeTracksChange([...prizeTracks, cat.slug]);
                            } else {
                              const newVal = prizeTracks.filter(
                                (t) => t !== cat.slug,
                              );
                              onPrizeTracksChange(
                                newVal.length > 0 ? newVal : null,
                              );
                            }
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <button
                        type="button"
                        className="text-sm cursor-pointer flex-1 flex items-center justify-between text-left bg-transparent border-none p-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          const checkbox = document.getElementById(
                            `prize-track-${cat.slug}`,
                          ) as HTMLInputElement;
                          if (checkbox) {
                            checkbox.click();
                          }
                        }}
                      >
                        <span>{label}</span>
                        <Badge
                          variant="secondary"
                          className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                        >
                          {count}
                        </Badge>
                      </button>
                    </div>
                  );
                })}
                {filteredPrizeCategories.length === 0 && (
                  <div className="px-2 py-2 text-xs text-muted-foreground text-center">
                    No prize tracks found
                  </div>
                )}
              </div>
            </div>

            <DropdownMenuSeparator />

            {/* Status Filter */}
            <DropdownMenuLabel className="text-xs font-normal">
              Status
            </DropdownMenuLabel>
            <div className="px-2 py-1.5">
              <Select
                value={status[0] || "all"}
                onValueChange={(value) => {
                  if (onStatusChange) {
                    onStatusChange(value === "all" ? null : [value]);
                  }
                }}
              >
                <SelectTrigger className="h-8 w-full">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {[
                    { label: "Unprocessed", value: "unprocessed" },
                    {
                      label: "Processing: Code Review",
                      value: "processing:code_review",
                    },
                    {
                      label: "Processing: Prize Category Review",
                      value: "processing:prize_category_review",
                    },
                    { label: "Processed", value: "processed" },
                    {
                      label: "Invalid: GitHub Inaccessible",
                      value: "invalid:github_inaccessible",
                    },
                    {
                      label: "Invalid: Rule Violation",
                      value: "invalid:rule_violation",
                    },
                    { label: "Errored", value: "errored" },
                  ].map((option) => {
                    const count = getFilterCounts("status", option.value);
                    return (
                      <SelectItem key={option.value} value={option.value}>
                        <span className="flex items-center justify-between w-full">
                          <span>{option.label}</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                          >
                            {count}
                          </Badge>
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <DropdownMenuSeparator />

            {/* Complexity Filter */}
            <DropdownMenuLabel className="text-xs font-normal">
              Complexity
            </DropdownMenuLabel>
            <div className="px-2 py-1.5">
              <Select
                value={complexity[0] || "all"}
                onValueChange={(value) => {
                  if (onComplexityChange) {
                    onComplexityChange(value === "all" ? null : [value]);
                  }
                }}
              >
                <SelectTrigger className="h-8 w-full">
                  <SelectValue placeholder="All Complexities" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Complexities</SelectItem>
                  {[
                    { label: "Beginner", value: "beginner" },
                    { label: "Intermediate", value: "intermediate" },
                    { label: "Advanced", value: "advanced" },
                  ].map((option) => {
                    const count = getFilterCounts("complexity", option.value);
                    return (
                      <SelectItem key={option.value} value={option.value}>
                        <span className="flex items-center justify-between w-full">
                          <span>{option.label}</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                          >
                            {count}
                          </Badge>
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <DropdownMenuSeparator />

            {/* Judged By Filter */}
            <DropdownMenuLabel className="text-xs font-normal">
              Judged By
            </DropdownMenuLabel>
            <div className="px-2 py-1.5">
              <Select
                value={judgedBy || "all"}
                onValueChange={(value) => {
                  onJudgedByChange?.(value === "all" ? null : value);
                }}
              >
                <SelectTrigger className="h-8 w-full">
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  {[
                    { id: UNJUDGED_FILTER_VALUE, name: "Not judged yet" },
                    ...judgeOptions,
                  ].map((option) => {
                    const count = getFilterCounts("judgedBy", option.id);
                    return (
                      <SelectItem key={option.id} value={option.id}>
                        <span className="flex items-center justify-between w-full">
                          <span>{option.name}</span>
                          <Badge
                            variant="secondary"
                            className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                          >
                            {count}
                          </Badge>
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <DropdownMenuSeparator />

            {/* Misc Filters */}
            <DropdownMenuCheckboxItem
              checked={hasGithub}
              onCheckedChange={(checked) => {
                if (onHasGithubChange) {
                  onHasGithubChange(!!checked);
                }
              }}
              onSelect={(e) => e.preventDefault()}
            >
              <span className="flex items-center justify-between w-full">
                <span>Has GitHub</span>
                <Badge
                  variant="secondary"
                  className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                >
                  {getFilterCounts("github", "true")}
                </Badge>
              </span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={showMlhPrizesOnly}
              onCheckedChange={(checked) => {
                if (onShowMlhPrizesOnlyChange) {
                  onShowMlhPrizesOnlyChange(!!checked);
                }
              }}
              onSelect={(e) => e.preventDefault()}
            >
              <span className="flex items-center justify-between w-full">
                <span>MLH Prize Tracks Only</span>
                <Badge
                  variant="secondary"
                  className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                >
                  {getFilterCounts("mlhPrize", "true")}
                </Badge>
              </span>
            </DropdownMenuCheckboxItem>

            <DropdownMenuSeparator />

            {/* Tech Stack Filter */}
            <DropdownMenuLabel className="text-xs font-normal">
              Tech Stack
            </DropdownMenuLabel>
            <div className="px-2 py-1.5 space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Mode:</span>
                <Select
                  value={techStackMode}
                  onValueChange={(value) => {
                    if (value === "intersection" || value === "union") {
                      onTechStackModeChange?.(value);
                    }
                  }}
                >
                  <SelectTrigger className="h-8 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="union">Union (OR)</SelectItem>
                    <SelectItem value="intersection">
                      Intersection (AND)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {/* Search bar for tech stack */}
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                <Input
                  placeholder="Search tech stack..."
                  value={techStackSearch}
                  onChange={(e) => setTechStackSearch(e.target.value)}
                  className="h-8 pl-7 text-base md:text-xs"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                />
              </div>
              <div className="max-h-[200px] overflow-y-auto space-y-1">
                {filteredTechStack.map((tech) => {
                  const count = getFilterCounts("techStack", tech);
                  return (
                    <div
                      key={tech}
                      className="flex items-center space-x-2 px-2"
                    >
                      <Checkbox
                        id={`tech-${tech}`}
                        checked={techStack.includes(tech)}
                        onCheckedChange={(checked) => {
                          if (onTechStackChange) {
                            if (checked) {
                              onTechStackChange([...techStack, tech]);
                            } else {
                              const newVal = techStack.filter(
                                (t) => t !== tech,
                              );
                              onTechStackChange(
                                newVal.length > 0 ? newVal : null,
                              );
                            }
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <button
                        type="button"
                        className="text-sm cursor-pointer flex-1 flex items-center justify-between text-left bg-transparent border-none p-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          const checkbox = document.getElementById(
                            `tech-${tech}`,
                          ) as HTMLInputElement;
                          if (checkbox) {
                            checkbox.click();
                          }
                        }}
                      >
                        <span>{tech}</span>
                        <Badge
                          variant="secondary"
                          className="ml-2 h-4 min-w-4 px-1 text-[10px] font-normal"
                        >
                          {count}
                        </Badge>
                      </button>
                    </div>
                  );
                })}
                {filteredTechStack.length === 0 && (
                  <div className="px-2 py-2 text-xs text-muted-foreground text-center">
                    No tech stacks found
                  </div>
                )}
              </div>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        {isFiltered && (
          <Button
            variant="ghost"
            onClick={handleResetFilters}
            className="h-10 px-2 lg:px-3"
          >
            Reset
            <X className="ml-2 h-4 w-4" />
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* Without onRunAll (e.g. guests, whose AI runs are quota-limited),
            only show this once specific projects are selected -- no bare
            "Run All Projects" affordance that could burn through a whole
            quota in one click. */}
        {onRunAll && onEntireJudging && !hasSelection ? (
          <ButtonGroup>
            <Button
              onClick={handleRunClick}
              variant={runButtonVariant === "default" ? "default" : "outline"}
              className={runButtonClassName}
            >
              <Play className="h-4 w-4" />
              Run All Projects
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant={
                    runButtonVariant === "default" ? "default" : "outline"
                  }
                  className={cn(
                    runButtonClassName,
                    "px-2",
                    runButtonVariant === "default" &&
                      "border-l border-white/25",
                  )}
                  aria-label="More run options"
                >
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuItem onSelect={handleRunClick} className="gap-2">
                  <Play className="h-4 w-4" />
                  <div>
                    <div>Run All Projects</div>
                    <div className="text-xs text-muted-foreground">
                      AI code and prize review
                    </div>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onEntireJudging} className="gap-2">
                  <Sparkles className="h-4 w-4" />
                  <div>
                    <div>Entire judging…</div>
                    <div className="text-xs text-muted-foreground">
                      Rank Entire prize categories
                    </div>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
        ) : (
          (onRunAll || (onRunSelected && hasSelection)) && (
            <Button
              onClick={handleRunClick}
              variant={runButtonVariant === "default" ? "default" : "outline"}
              className={runButtonClassName}
            >
              <Play className="h-4 w-4" />
              {hasSelection
                ? `Run ${selectedIds.length} Selected`
                : "Run All Projects"}
            </Button>
          )
        )}
        {hasFailedProjects && onRerunFailed && (
          <Button onClick={onRerunFailed} variant="outline" className="gap-2">
            <RefreshCw className="h-4 w-4" />
            Rerun Failed ({failedProjectsCount})
          </Button>
        )}
        {/* View Mode Dropdown */}
        {onViewModeChange && (
          <ViewModeDropdown
            viewMode={viewMode}
            onViewModeChange={onViewModeChange}
          />
        )}
        {onImport && (
          <Button
            onClick={onImport}
            variant={importVariant === "default" ? "default" : "outline"}
            className={importClassName}
          >
            {viewMode === "judging" ? (
              <>
                <Download className="h-4 w-4" />
                Export CSV
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" />
                Import CSV
              </>
            )}
          </Button>
        )}
        {onAddProject && (
          <Button onClick={onAddProject} variant="outline" className="gap-2">
            <Plus className="h-4 w-4" />
            Add Project
          </Button>
        )}
      </div>
    </div>
  );
}
